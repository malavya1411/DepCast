/** @type {import('tailwindcss').Config} */
export default {
  content: ['./index.html', './src/**/*.{js,jsx}'],
  theme: {
    extend: {
      colors: {
        dc: {
          canvas: '#F6F7F9',
          surface: '#FFFFFF',
          subtle: '#F1F3F6',
          border: '#D1D5DB',
          'border-strong': '#9CA3AF',
          ink: '#111827',
          'ink-secondary': '#374151',
          // #4B5563 maintains >= 6.5:1 contrast even on #F1F3F6 subtle grey surfaces.
          'ink-muted': '#4B5563',
          action: '#0F172A',
          'action-hover': '#1E293B',
          focus: '#1D4ED8',
        },
      },
      fontFamily: {
        // Pure system font stacks — no external font requests.
        sans: [
          'ui-sans-serif',
          'system-ui',
          '-apple-system',
          'BlinkMacSystemFont',
          '"Segoe UI"',
          'Roboto',
          '"Helvetica Neue"',
          'Arial',
          'sans-serif',
        ],
        mono: [
          'ui-monospace',
          'SFMono-Regular',
          'Menlo',
          'Monaco',
          'Consolas',
          '"Liberation Mono"',
          '"Courier New"',
          'monospace',
        ],
      },
    },
  },
  plugins: [],
};
