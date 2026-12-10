// Fills the departments and resources tables from server/catalog.js ONCE (marked in app_meta as
// catalog_seeded). After that the database is the only source: admins add, rename, deactivate and price
// them on the Catalog page, and a restart never overwrites those changes. A database set up by an older
// version (which re-copied catalog.js on every start) keeps its current rows and values; only names
// missing from it are added, that one time.
// pool: anything with query(sql, params) -> [rows] (a mysql2 pool).
export async function seedCatalog(pool, { departments = [], resources = [] }) {
  const [done] = await pool.query("SELECT v FROM app_meta WHERE k = 'catalog_seeded'");
  if (done.length) return false;
  const key = (n) => String(n).trim().replace(/\s+/g, " ").toLowerCase().slice(0, 191);
  if (departments.length) {
    await pool.query("INSERT IGNORE INTO departments (name, name_key) VALUES ?", [departments.map((n) => [String(n).trim(), key(n)])]);
  }
  if (resources.length) {
    await pool.query("INSERT IGNORE INTO resources (name, name_key, price) VALUES ?", [resources.map((r) => [String(r.name).trim(), key(r.name), Number(r.value) || 0])]);
  }
  await pool.query("INSERT IGNORE INTO app_meta (k, v) VALUES ('catalog_seeded', ?)", [new Date().toISOString()]);
  return true;
}
