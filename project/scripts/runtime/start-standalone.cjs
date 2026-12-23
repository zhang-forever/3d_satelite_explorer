const path = require("node:path");

// The generated server changes cwd; resolve the cache before that so local
// development, the production server, and maintenance commands use one directory.
process.env.CELESTRAK_CACHE_DIR ||= path.resolve(__dirname, "..", "..", "..", ".cache", "celestrak");
process.env.HOSTNAME ||= "0.0.0.0";
const distDir = process.env.NEXT_PUBLIC_DATA_MODE === "snapshot" ? ".next-static" : ".next";
require(path.resolve(__dirname, "..", "..", "..", distDir, "standalone", "server.js"));
