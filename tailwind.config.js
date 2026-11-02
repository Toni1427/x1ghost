/** @type {import('tailwindcss').Config} */
export default {
  content: [
    "./index.html",
    "./src/**/*.{js,ts,jsx,tsx}",
  ],
  theme: {
    extend: {
      colors: {
        ghost: {
          black: '#000000',
          dark: '#080808',
          card: '#0f0f0f',
          border: '#1f241f',
          neon: '#00FF00',
          'neon-hover': '#1aff1a',
          'neon-glow': 'rgba(0, 255, 0, 0.4)',
          text: '#f0fdf4',
          muted: '#809080',
        },
        whatsapp: {
          teal: '#075E54',
          'teal-dark': '#128C7E',
          'teal-header': '#202C33',
          green: '#25D366',
          'green-dark': '#00a884',
          'outgoing-bubble': '#E7FFDB',
          'outgoing-bubble-dark': '#005C4B',
          'incoming-bubble': '#FFFFFF',
          'incoming-bubble-dark': '#202C33',
          'bg-light': '#EFEAE2',
          'bg-dark': '#0B141A',
          blue: '#34B7F1',
          gray: '#8696A0',
        }
      },
      boxShadow: {
        'neon': '0 0 15px rgba(0, 255, 0, 0.4)',
        'neon-lg': '0 0 25px rgba(0, 255, 0, 0.6)',
      },
      fontFamily: {
        sans: ['Segoe UI', 'Helvetica Neue', 'Helvetica', 'Lucida Grande', 'Arial', 'sans-serif'],
      }
    },
  },
  plugins: [],
}
