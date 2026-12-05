/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,ts,jsx,tsx}'],
  theme: {
    extend: {
      colors: {
        mc: {
          bg: '#0e1116',
          panel: '#161b22',
          card: '#1c222b',
          border: '#2b3340',
          green: '#52c41a',
          emerald: '#2ea043',
          slot: '#8b8b8b',
          slotLight: '#ffffff',
          slotDark: '#373737',
          panelGui: '#c6c6c6',
          tooltipBg: '#100010',
          tooltipBorder: '#5000ff',
        },
      },
      fontFamily: {
        mono: ['JetBrains Mono', 'Consolas', 'monospace'],
      },
    },
  },
  plugins: [],
};
