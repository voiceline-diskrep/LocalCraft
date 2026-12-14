import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { app, BrowserWindow, dialog, ipcMain, shell } from 'electron';
import { ConfigStore, createDefaultDimensionLocks } from './services/ConfigStore';
import { JavaManager, getRequiredJavaMajor } from './services/JavaManager';
import { EngineDownloader } from './services/EngineDownloader';
import { PropertiesService } from './services/PropertiesService';
import { ServerProcessManager } from './services/ServerProcessManager';
import { TelemetryService } from './services/TelemetryService';
import { PlayerService } from './services/PlayerService';
import { MapService } from './services/MapService';
import { WebMapServer } from './services/WebMapServer';
import { BackupService } from './services/BackupService';
import { AddonService } from './services/AddonService';
import { NetworkService } from './services/NetworkService';
import { SchedulerService } from './services/SchedulerService';
import { PlayitService } from './services/PlayitService';
import { PortBridgeService } from './services/PortBridgeService';
import { ChunkPreloadService } from './services/ChunkPreloadService';
import { DimensionLockService } from './services/DimensionLockService';
import type {
  ChunkPreloadOptions,
  DeleteServerResult,
  DimensionLocksConfig,
  NetworkSettings,
  ScheduledTaskConfig,
  ServerEngine,
  ServerProfile,
} from '../src/types/server';

let mainWindow: BrowserWindow | null = null;
let isQuitting = false;

const configStore = new ConfigStore();
const javaManager = new JavaManager(configStore.runtimesDir);
const engineDownloader = new EngineDownloader();
const propsService = new PropertiesService();
const processManager = new ServerProcessManager();
const telemetryService = new TelemetryService(processManager);
const playerService = new PlayerService(processManager);
const mapService = new MapService(playerService);
const webMapServer = new WebMapServer(configStore, mapService);
const backupService = new BackupService(configStore.backupsDir, processManager);
const addonService = new AddonService();
const networkService = new NetworkService(configStore);
const playitService = new PlayitService(configStore.runtimesDir);
const portBridgeService = new PortBridgeService();
const schedulerService = new SchedulerService(configStore, backupService, processManager, networkService);
const chunkPreloadService = new ChunkPreloadService(processManager, mapService, addonService);
const dimensionLockService = new DimensionLockService(configStore, processManager);

processManager.setProfileResolver((id) => configStore.getServer(id));

function createWindow(): void {
  mainWindow = new BrowserWindow({
    width: 1320,
    height: 840,
    minWidth: 1040,
    minHeight: 680,
    backgroundColor: '#0e1116',
    title: 'LocalCraft — Minecraft Server Hoster',
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  if (process.env.VITE_DEV_SERVER_URL) {
    void mainWindow.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    void mainWindow.loadFile(path.join(__dirname, '../dist/index.html'));
  }
}

function sendProgress(label: string, percent: number): void {
  mainWindow?.webContents.send('event:downloadProgress', { label, percent });
}

processManager.setConsoleListener((line) => {
  mainWindow?.webContents.send('event:consoleLine', line);
});

chunkPreloadService.setStatusListener((status) => {
  mainWindow?.webContents.send('event:preloadStatus', status);
});

dimensionLockService.setConfigChangedListener(() => {
  mainWindow?.webContents.send('event:configUpdated');
});

function registerIpc(): void {
  ipcMain.handle('config:get', () => configStore.getConfig());
  ipcMain.handle('config:setActiveServer', (_, id: string | null) => configStore.setActiveServer(id));

  ipcMain.handle(
    'server:create',
    async (
      _,
      input: {
        name: string;
        engine: ServerEngine;
        mcVersion: string;
        ramMinMb: number;
        ramMaxMb: number;
        crackedMode: boolean;
        port?: number;
        eulaAccepted: boolean;
      }
    ) => {
      const id = crypto.randomUUID();
      const safeFolder = `${input.name.replace(/[^a-zA-Z0-9_-]/g, '_')}-${id.slice(0, 6)}`;
      const directory = path.join(configStore.serversDir, safeFolder);
      const { port: nextPort, rconPort } = configStore.getNextAvailablePorts();
      const port = input.port ?? nextPort;
      const rconPassword = ConfigStore.generatePassword(16);

      const javaInfo = await javaManager.resolveOrInstallJava(input.mcVersion, sendProgress);
      const { forgeVersion } = await engineDownloader.setupServer({
        serverDir: directory,
        engine: input.engine,
        mcVersion: input.mcVersion,
        javaPath: javaInfo.path,
        port,
        rconPort,
        rconPassword,
        crackedMode: input.crackedMode,
        eulaAccepted: input.eulaAccepted,
        onProgress: sendProgress,
      });

      const profile: ServerProfile = {
        id,
        name: input.name,
        engine: input.engine,
        mcVersion: input.mcVersion,
        forgeVersion,
        javaPath: javaInfo.path,
        ramMinMb: input.ramMinMb,
        ramMaxMb: input.ramMaxMb,
        useAikarsFlags: input.engine === 'paper',
        crackedMode: input.crackedMode,
        port,
        rconPort,
        rconPassword,
        directory,
        autoRestart: false,
        alwaysOn: false,
        autoPauseEnabled: true,
        autoPauseSeconds: 60,
        autoPauseMode: 'hibernate',
        dimensionLocks: createDefaultDimensionLocks(),
        createdAt: new Date().toISOString(),
      };

      configStore.addServer(profile);
      configStore.setActiveServer(profile.id);
      return profile;
    }
  );

  ipcMain.handle('server:update', (_, id: string, patch: Partial<ServerProfile>) => {
    const updated = configStore.updateServer(id, patch);
    if (updated) {
      processManager.syncProfile(updated);
      if (patch.crackedMode !== undefined || patch.port !== undefined) {
        propsService.save(updated.directory, {
          'online-mode': updated.crackedMode ? 'false' : 'true',
          'server-port': String(updated.port),
        });
      }
    }
    return updated;
  });

  ipcMain.handle('server:delete', async (_, id: string, deleteFiles: boolean): Promise<DeleteServerResult> => {
    const srv = configStore.getServer(id);
    if (!srv) return { ok: false, deletedFiles: false, warning: 'Server not found.' };

    await chunkPreloadService.cancel(id).catch(() => {});
    await processManager.stopServer(id).catch(() => {});
    // Give Windows a brief moment to release session.lock / JAR handles after Java exits
    await new Promise((r) => setTimeout(r, 400));

    let deletedFiles = false;
    let warning: string | undefined;
    if (deleteFiles && fs.existsSync(srv.directory)) {
      try {
        fs.rmSync(srv.directory, { recursive: true, force: true, maxRetries: 6, retryDelay: 250 });
        deletedFiles = true;
      } catch (err) {
        warning = `Server removed from LocalCraft, but some files in ${srv.directory} were locked by another program (${String(err)}). You can delete the folder manually.`;
      }
    }

    const ok = configStore.deleteServer(id);
    return { ok, deletedFiles, warning };
  });

  ipcMain.handle('server:openFolder', (_, id: string) => {
    const srv = configStore.getServer(id);
    if (srv && fs.existsSync(srv.directory)) void shell.openPath(srv.directory);
  });

  ipcMain.handle('java:detect', () => javaManager.detectJavaInstallations());
  ipcMain.handle('java:install', (_, major: number) => javaManager.installJava(major, sendProgress));
  ipcMain.handle('versions:list', (_, engine: ServerEngine) => engineDownloader.listVersions(engine));

  ipcMain.handle('server:start', async (_, id: string) => {
    let srv = configStore.getServer(id);
    if (!srv) throw new Error('Server not found');

    // Auto-verify & upgrade Java runtime if MC version requires a newer Java (e.g. 26.3 requires Java 25)
    const requiredMajor = getRequiredJavaMajor(srv.mcVersion);
    const currentJava = await javaManager.probeJavaExe(srv.javaPath);
    if (!currentJava || currentJava.majorVersion < requiredMajor) {
      const resolved = await javaManager.resolveOrInstallJava(srv.mcVersion, sendProgress);
      srv = configStore.updateServer(srv.id, { javaPath: resolved.path }) ?? srv;
    }

    const net = configStore.getConfig().network;
    if (net.connectionMode === 'playit' && net.autoStartPlayit) {
      void playitService.start(sendProgress).catch(() => {});
    } else if (net.connectionMode === 'duckdns') {
      if (net.autoPortForwardUpnp !== false) {
        void networkService.upnpForwardPort(srv.port, 'LocalCraft Minecraft');
        if (net.webMapEnabled && net.webMapPort) {
          void networkService.upnpForwardPort(net.webMapPort, 'LocalCraft WebMap');
        }
      }
      if (net.autoUpdateDuckDns) {
        void networkService.syncDuckDns();
      }
    }
    await processManager.startServer(srv);

    // If this server isn't on 25565 and 25565 is free, auto-bridge 25565 -> srv.port
    // so default playit.gg Minecraft tunnels (127.0.0.1:25565) connect seamlessly.
    if (srv.port !== 25565) {
      void portBridgeService.startBridge(srv.id, 25565, srv.port);
    }
  });
  ipcMain.handle('server:stop', async (_, id: string) => {
    portBridgeService.stopForServer(id);
    await chunkPreloadService.cancel(id).catch(() => {});
    await processManager.stopServer(id);
  });
  ipcMain.handle('server:pause', async (_, id: string) => {
    const srv = configStore.getServer(id);
    if (!srv) return;
    await chunkPreloadService.cancel(id).catch(() => {});
    await processManager.pauseServer(srv, 'Manually paused');
  });
  ipcMain.handle('server:resume', async (_, id: string) => {
    const srv = configStore.getServer(id);
    if (!srv) return;
    await processManager.resumeServer(srv);
  });
  ipcMain.handle('server:restart', async (_, id: string) => {
    const srv = configStore.getServer(id);
    if (!srv) return;
    await chunkPreloadService.cancel(id).catch(() => {});
    await processManager.stopServer(id);
    await processManager.startServer(srv);
  });
  ipcMain.handle('server:kill', (_, id: string) => {
    void chunkPreloadService.cancel(id).catch(() => {});
    processManager.killServer(id);
  });
  ipcMain.handle('server:command', (_, id: string, cmd: string) => processManager.sendCommand(id, cmd));
  ipcMain.handle('server:consoleHistory', (_, id: string) => processManager.getConsoleHistory(id));

  // Chunk Pre-loader
  ipcMain.handle('preload:estimate', (_, id: string, options: ChunkPreloadOptions) => {
    const srv = configStore.getServer(id);
    if (!srv) throw new Error('Server not found');
    return chunkPreloadService.estimate(srv, options);
  });
  ipcMain.handle('preload:status', (_, id: string) => chunkPreloadService.getStatus(id));
  ipcMain.handle('preload:start', (_, id: string, options: ChunkPreloadOptions) => {
    const srv = configStore.getServer(id);
    if (!srv) throw new Error('Server not found');
    return chunkPreloadService.start(srv, options);
  });
  ipcMain.handle('preload:pause', (_, id: string) => chunkPreloadService.pause(id));
  ipcMain.handle('preload:resume', (_, id: string) => chunkPreloadService.resume(id));
  ipcMain.handle('preload:cancel', (_, id: string) => chunkPreloadService.cancel(id));
  ipcMain.handle('preload:installChunky', (_, id: string) => {
    const srv = configStore.getServer(id);
    if (!srv) throw new Error('Server not found');
    return chunkPreloadService.installChunky(srv);
  });

  // Dimension Locks (Nether & End)
  ipcMain.handle('dimensionLocks:update', (_, id: string, locks: DimensionLocksConfig) => {
    const updated = configStore.updateServer(id, { dimensionLocks: locks });
    if (updated) processManager.syncProfile(updated);
    return updated;
  });

  ipcMain.handle('telemetry:all', () => telemetryService.collectAll(configStore.getServers()));

  ipcMain.handle('properties:get', (_, id: string) => {
    const srv = configStore.getServer(id);
    return srv ? propsService.read(srv.directory) : {};
  });
  ipcMain.handle('properties:save', (_, id: string, props: Record<string, string>) => {
    const srv = configStore.getServer(id);
    if (!srv) return;
    propsService.save(srv.directory, props);
    if (props['online-mode'] !== undefined) {
      configStore.updateServer(id, { crackedMode: props['online-mode'] === 'false' });
    }
    if (props['server-port'] !== undefined) {
      const p = parseInt(props['server-port'], 10);
      if (!Number.isNaN(p)) configStore.updateServer(id, { port: p });
    }
  });

  ipcMain.handle('players:list', (_, id: string) => {
    const srv = configStore.getServer(id);
    return srv ? playerService.listPlayers(srv) : [];
  });
  ipcMain.handle('players:action', (_, id: string, action) => playerService.performAction(id, action));

  ipcMain.handle('map:snapshot', (_, id: string, dim: 'overworld' | 'nether' | 'end') => {
    const srv = configStore.getServer(id);
    if (!srv) throw new Error('Server not found');
    return mapService.getSnapshot(srv, dim);
  });
  ipcMain.handle('webmap:status', () => ({ running: webMapServer.isRunning(), port: webMapServer.getPort() }));

  ipcMain.handle('backups:list', (_, id: string) => backupService.listBackups(id));
  ipcMain.handle('backups:create', (_, id: string) => {
    const srv = configStore.getServer(id);
    if (!srv) throw new Error('Server not found');
    return backupService.createBackup(srv);
  });
  ipcMain.handle('backups:restore', (_, id: string, backupId: string) => {
    const srv = configStore.getServer(id);
    if (!srv) throw new Error('Server not found');
    backupService.restoreBackup(srv, backupId);
  });
  ipcMain.handle('backups:delete', (_, id: string, backupId: string) => backupService.deleteBackup(id, backupId));

  ipcMain.handle('addons:list', (_, id: string) => {
    const srv = configStore.getServer(id);
    return srv ? addonService.listAddons(srv) : [];
  });
  ipcMain.handle('addons:toggle', (_, id: string, fileName: string) => {
    const srv = configStore.getServer(id);
    return srv ? addonService.toggleAddon(srv, fileName) : [];
  });
  ipcMain.handle('addons:delete', (_, id: string, fileName: string) => {
    const srv = configStore.getServer(id);
    return srv ? addonService.deleteAddon(srv, fileName) : [];
  });
  ipcMain.handle('addons:import', async (_, id: string) => {
    const srv = configStore.getServer(id);
    if (!srv) return [];
    const res = await dialog.showOpenDialog({
      properties: ['openFile'],
      filters: [{ name: 'Minecraft JARs', extensions: ['jar'] }],
    });
    if (res.canceled || res.filePaths.length === 0) return addonService.listAddons(srv);
    return addonService.importLocalFile(srv, res.filePaths[0]);
  });
  ipcMain.handle('addons:searchModrinth', (_, q: string, engine: ServerEngine, mcVer: string) =>
    addonService.searchModrinth(q, engine, mcVer)
  );
  ipcMain.handle('addons:installModrinth', (_, id: string, projectId: string) => {
    const srv = configStore.getServer(id);
    if (!srv) throw new Error('Server not found');
    return addonService.installFromModrinth(srv, projectId);
  });

  ipcMain.handle('network:update', async (_, patch: Partial<NetworkSettings>) => {
    const updated = configStore.updateNetwork(patch);
    if (updated.webMapEnabled) {
      await webMapServer.start(updated.webMapPort || 8123);
    } else {
      webMapServer.stop();
    }
    return updated;
  });
  ipcMain.handle('network:info', async () => ({
    localIp: networkService.getLocalIp(),
    publicIp: await networkService.getPublicIp(),
  }));
  ipcMain.handle('network:syncDuckDns', () => networkService.syncDuckDns());
  ipcMain.handle('network:upnpForward', (_, port: number) => networkService.upnpForwardPort(port));
  ipcMain.handle('network:checkPort', (_, port: number) => networkService.checkPort(port));

  ipcMain.handle('playit:status', async () => {
    const st = await playitService.getStatus();
    if (st.detectedAddress && !configStore.getConfig().network.playitAddress) {
      configStore.updateNetwork({ playitAddress: st.detectedAddress });
    }
    return st;
  });
  ipcMain.handle('playit:start', () => playitService.start(sendProgress));
  ipcMain.handle('playit:stop', () => playitService.stop());
  ipcMain.handle('playit:download', () => playitService.downloadAgent(sendProgress));
  ipcMain.handle('app:openExternal', (_, url: string) => {
    if (url.startsWith('https://') || url.startsWith('http://')) {
      return shell.openExternal(url);
    }
  });

  ipcMain.handle('schedules:upsert', (_, task: ScheduledTaskConfig) => configStore.upsertSchedule(task));
  ipcMain.handle('schedules:delete', (_, taskId: string) => configStore.deleteSchedule(taskId));
}

app.whenReady().then(async () => {
  // Log any unexpected main-process errors to %APPDATA%/LocalCraft/crash.log instead of silently crashing
  const crashLogPath = path.join(os.homedir(), 'AppData', 'Roaming', 'LocalCraft', 'crash.log');
  const logCrash = (label: string, err: unknown) => {
    try {
      const msg = `[${new Date().toISOString()}] ${label}: ${err instanceof Error ? err.stack || err.message : String(err)}\n`;
      fs.appendFileSync(crashLogPath, msg, 'utf-8');
    } catch {
      // ignore logging error
    }
  };
  process.on('uncaughtException', (err) => logCrash('uncaughtException', err));
  process.on('unhandledRejection', (reason) => logCrash('unhandledRejection', reason));

  registerIpc();
  schedulerService.start();
  dimensionLockService.start();

  const netCfg = configStore.getConfig().network;
  if (netCfg.webMapEnabled) {
    void webMapServer.start(netCfg.webMapPort || 8123).catch(() => {});
  }

  createWindow();

  // Auto-start any servers configured with Always-On (note: 60s auto-pause still applies when empty!)
  const alwaysOnServers = configStore.getServers().filter((s) => s.alwaysOn);
  if (alwaysOnServers.length > 0) {
    setTimeout(() => {
      for (const srv of alwaysOnServers) {
        if (processManager.getStatus(srv.id) === 'offline') {
          void processManager.startServer(srv).catch(() => {});
        }
      }
    }, 1500);
  }
});

app.on('before-quit', async (e) => {
  if (isQuitting) return;
  portBridgeService.stop();
  const hasActiveServers =
    processManager.getAllInstances().length > 0 ||
    configStore.getServers().some((s) => processManager.getStatus(s.id) === 'paused');

  if (hasActiveServers) {
    e.preventDefault();
    isQuitting = true;
    schedulerService.stop();
    dimensionLockService.stop();
    await chunkPreloadService.cancelAll().catch(() => {});
    webMapServer.stop();
    playitService.stop();
    await processManager.stopAll();
    app.quit();
  } else {
    dimensionLockService.stop();
    playitService.stop();
  }
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
