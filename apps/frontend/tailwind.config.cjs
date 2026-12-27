/** @type {import('tailwindcss').Config} */
module.exports = {
  content: ["./index.html", "./src/**/*.{js,ts,jsx,tsx}"],
  theme: {
    extend: {
      colors: {
        navy: {
          950: "#07111f",
          900: "#0b1728",
          850: "#101e30",
          800: "#16253a"
        },
        live: "#4ade80"
      },
      boxShadow: {
        panel: "0 18px 50px rgba(2, 8, 23, 0.28)",
        glow: "0 0 30px rgba(74, 222, 128, 0.14)"
      }
    }
  },
  plugins: []
};
