/** @type {import('tailwindcss').Config} */
export default {
  content: ["./index.html", "./src/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        omafit: {
          bg: "#f6f0e2",
          surface: "#ffffff",
          ink: "#16100a",
          muted: "#5c5248",
          border: "#e5dccb",
          accent: "#d96845",
          "accent-hover": "#c25533",
          "safe-bg": "#f2f7f1",
          "safe-ink": "#1f5c2e",
          "error-bg": "#fdf2f0",
          "error-ink": "#9b2c1c",
        },
      },
      fontFamily: {
        sans: [
          "-apple-system",
          "BlinkMacSystemFont",
          '"Segoe UI"',
          "Roboto",
          "Inter",
          "sans-serif",
        ],
      },
    },
  },
  plugins: [],
};
