const { copyFileSync } = require("node:fs");

copyFileSync("src/plugin.js", "main.js");
copyFileSync("src/styles.css", "styles.css");
