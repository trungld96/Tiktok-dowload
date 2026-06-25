import type { Config } from "tailwindcss";

const config: Config = {
  content: ["./app/**/*.{ts,tsx}", "./components/**/*.{ts,tsx}"],
  theme: {
    extend: {
      colors: {
        brand: {
          50: "#fff1f4",
          100: "#ffe1e8",
          500: "#fe2c55",
          600: "#e11d48",
          700: "#be123c",
        },
        ink: {
          900: "#0b0d12",
          800: "#12151c",
          700: "#1b1f29",
          600: "#252a36",
          500: "#3a4150",
        },
      },
      fontFamily: {
        sans: ["Inter", "ui-sans-serif", "system-ui", "sans-serif"],
      },
      boxShadow: {
        glow: "0 10px 40px -10px rgba(254, 44, 85, 0.45)",
      },
    },
  },
  plugins: [],
};

export default config;
