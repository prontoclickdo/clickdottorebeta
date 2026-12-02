// Controllo automatico del JavaScript del sito (eseguito anche da GitHub Actions)
import js from "@eslint/js";
import globals from "globals";

export default [
  { ignores: ["node_modules/**", "vendor/**", "vendor-src/**", "supabase/**", "tailwind.config.js"] },
  js.configs.recommended,
  {
    files: ["**/*.js"],
    languageOptions: { ecmaVersion: 2022, sourceType: "module", globals: { ...globals.browser, L: "readonly", qrcode: "readonly" } },
    rules: {
      "no-unused-vars": ["error", { args: "none", caughtErrors: "none" }],
      "no-empty": ["error", { allowEmptyCatch: true }],
    },
  },
  {
    // script "classici" delle pagine (non moduli): le funzioni dichiarate sono globali e usate anche da altri script
    files: ["js/index-1.js", "js/index-2.js", "js/index-3.js", "js/index-4.js", "js/index-6.js", "js/lavora-con-noi-1.js", "theme.js", "cookie-consent.js"],
    languageOptions: { sourceType: "script" },
    rules: { "no-unused-vars": ["error", { vars: "local", args: "none", caughtErrors: "none" }] },
  },
  {
    // funzioni di Cloudflare Pages (eseguite sui server di Cloudflare)
    files: ["functions/**/*.js"],
    languageOptions: { globals: { ...globals.serviceworker } },
  },
];
