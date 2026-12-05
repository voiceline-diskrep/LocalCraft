/// <reference types="vite/client" />
import type { LocalCraftAPI } from '../electron/preload';

declare global {
  interface Window {
    localcraft: LocalCraftAPI;
  }
}
