export default {
  darkMode: 'class',
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        studio: {
          bg: '#07090e',
          panel: '#0e131d',
          surface: '#141b29',
          border: '#1f293d',
          accent: '#3b82f6',
          violet: '#7c3aed',
        },
      },
    },
  },
  plugins: [],
};
