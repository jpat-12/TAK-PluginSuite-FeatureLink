const { readConfig } = require("./src/config");
const { createApp } = require("./src/app");

let config;
try {
  config = readConfig();
} catch (err) {
  console.error(err.message);
  process.exit(1);
}

const server = createApp(config).listen(config.port, () => {
  console.log(`FeatureLink is listening on port ${config.port} for ${config.publicOrigin}`);
});
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    server.close(() => process.exit(0));
    setTimeout(() => process.exit(0), 5000).unref();
  });
}
