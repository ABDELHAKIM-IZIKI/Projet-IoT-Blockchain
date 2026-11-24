require("dotenv").config();
const { Pool } = require("pg");

module.exports = new Pool({
  connectionString: process.env.DATABASE_URL || "postgres://trace_api:api_pw@localhost:5432/trace",
});
