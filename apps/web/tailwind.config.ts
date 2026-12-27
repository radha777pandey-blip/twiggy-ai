import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx,mdx}",
    "./hooks/**/*.{js,ts,jsx,tsx,mdx}",
    "./lib/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        brand: {
          50: "#FFF7ED",
          100: "#FFEDD5",
          200: "#FED7AA",
          300: "#FDBA74",
          400: "#FB923C",
          500: "#F97316",
          600: "#EA580C",
          700: "#C2410C",
          800: "#9A3412",
          900: "#7C2D12",
        },
        surface: {
          bg: "#FAF9F6",
          card: "#FFFFFF",
          muted: "#F4F1EC",
          border: "#E9E4DC",
        },
        ink: {
          DEFAULT: "#18181B",
          secondary: "#52525B",
          muted: "#71717A",
        },
        safe: {
          50: "#ECFDF5",
          100: "#D1FAE5",
          600: "#16A34A",
          700: "#15803D",
        },
      },
      fontFamily: {
        sans: ["var(--font-jakarta)", "system-ui", "sans-serif"],
        mono: ["var(--font-mono)", "ui-monospace", "monospace"],
      },
      boxShadow: {
        soft: "0 2px 12px -2px rgba(24, 24, 27, 0.06), 0 1px 3px rgba(24, 24, 27, 0.04)",
        card: "0 8px 28px -8px rgba(24, 24, 27, 0.08), 0 2px 6px rgba(24, 24, 27, 0.04)",
        glow: "0 8px 30px -6px rgba(234, 88, 12, 0.30)",
      },
    },
  },
  plugins: [],
};

export default config;
