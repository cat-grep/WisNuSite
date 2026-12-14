// Apply explicit owner decisions to a frozen, read-only database inventory.
// No database mutation, inference of license terms, or automatic public upload.
const fs = require('node:fs'), crypto = require('node:crypto');
const hash = bytes => crypto.createHash('sha256').update(bytes).digest('hex');
function csv(text) {
  text = text.replace(/^\uFEFF/, '');
  const rows = []; let row = [], value = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') { if (quoted && text[i + 1] === '"') { value += '"'; i++; } else quoted = !quoted; }
    else if (c === ',' && !quoted) { row.push(value); value = ''; }
    else if (c === '\n' && !quoted) { row.push(value.replace(/\r$/, '')); if (row.some(Boolean)) rows.push(row); row = []; value = ''; }
    else value += c;
  }
  if (quoted) throw Error('Unclosed CSV quote');
  if (value || row.length) { row.push(value.replace(/\r$/, '')); rows.push(row); }
  const headers = rows.shift();
  return rows.map((values, i) => { if (values.length !== headers.length) throw Error('Malformed CSV row ' + (i + 2)); return Object.fromEntries(headers.map((key, n) => [key, values[n]])); });
}
function applyReview(old, inventory, bytes, recordedOn, reviewFile = 'config/data_license_review.csv') {
  const rows = csv(bytes.toString('utf8')), byId = new Map(), inventoryOnly = [];
  for (const row of rows) {
    const decision = row.owner_decision.trim().toLowerCase();
    if (!['include', 'exclude', 'hold'].includes(decision)) throw Error('Missing/invalid owner decision: ' + row.dataset_name);
    const record = {dataset_name: row.dataset_name, decision,
      evidence_url: row.owner_evidence_url.trim() || null, reviewed_on: row.owner_reviewed_on.trim() || null,
      source_reference: row.source_url_as_supplied || null, source_identity_notes: row.review_notes || null};
    if (!row.database_layer_id) { inventoryOnly.push(record); continue; }
    if (byId.has(row.database_layer_id)) throw Error('Duplicate source decision');
    byId.set(row.database_layer_id, record);
  }
  const live = new Map(inventory.sources.map(r => [r.layer_id, r]));
  if (live.size !== byId.size || [...live.keys()].some(id => !byId.has(id))) throw Error('Review/catalog identity mismatch');
  const policy = structuredClone(old);
  policy.reviewed_on = recordedOn;
  policy.package_version = old.package_version || 'v3';
  policy.selection = 'Owner include/exclude decisions; explicit versions and fields only. Owner approval is recorded separately from verified publisher license evidence.';
  policy.owner_review = {file: reviewFile, sha256: hash(bytes), recorded_on: recordedOn,
    decisions: Object.fromEntries(byId), inventory_only: inventoryOnly};
  const blockedNames = /(?:email|e_mail|telephone|phone|contact|edit_by|update_lname|last_update_user_id|assigned_engineer|owner_name|^path$|^description$|^snippet$|^cr_notes$|^textbox\d+$|^google_formatted_address$)/i;
  for (const entry of policy.entries) {
    if (entry.layer_id.startsWith('admin_')) continue; // Boundary decisions were not part of this CSV.
    const owner = byId.get(entry.layer_id), source = live.get(entry.layer_id);
    entry.owner_decision = owner.decision;
    entry.version_id = source.version_id;
    if (owner.decision !== 'include') {
      entry.status = owner.decision === 'exclude' ? 'excluded' : 'unverified';
      entry.reason = 'Owner explicitly selected ' + owner.decision + '; do not export this source or its raster.';
      continue;
    }
    const previous = entry.status === 'approved';
    entry.status = 'approved';
    entry.role = 'source';
    entry.vector_table = source.vector_table;
    entry.raster_table = source.raster_table;
    entry.source_url = source.source_url || null;
    entry.columns = source.columns.filter(c => !['fid', 'ogc_fid', 'gpkg_fid'].includes(c.name) && !blockedNames.test(c.name));
    entry.excluded_columns = source.columns.filter(c => !entry.columns.some(allowed => allowed.name === c.name)).map(c => c.name);
    entry.metadata = Object.fromEntries(['name', 'publisher', 'source_url', 'source_product', 'description', 'preprocessing', 'geometry_type', 'raster_semantics', 'unit'].map(k => [k, source[k] ?? null]));
    if (!previous) {
      const key = 'owner_' + entry.layer_id;
      entry.evidence = key;
      policy.evidence[key] = {basis: 'owner_review', license: null, publisher_terms_verified: false,
        source_url: source.source_url || null, url: owner.evidence_url,
        owner_reviewed_on: owner.reviewed_on, recorded_on: recordedOn,
        summary: 'Owner selected include. No exact license or review date is inferred from blank evidence fields.'};
      entry.attribution = (source.publisher || 'Publisher not documented') + '. ' + (source.source_product || source.name) + '.';
      entry.reason = 'Included by explicit owner decision. Exact publisher license evidence remains unrecorded unless provided in the review record.';
    }
    entry.approval_basis = policy.evidence[entry.evidence].basis === 'owner_review' ? 'owner_review' : 'publisher_evidence';
    entry.modifications = (source.preprocessing || 'Project import: CRS transformation, clipping and analysis-grid preparation as recorded by the application.') +
      ' Source geometry and imported raster are retained. Only the listed attributes are exported; contact/editor/path/free-text fields listed in excluded_columns are omitted. Source links with unresolved identity notes are references, not proof of an exact upstream edition.';
    if (source.name.startsWith('Cultural Resource')) entry.required_values = {restrict_: 'Unrestricted'};
  }
  return policy;
}
if (require.main === module) {
  const [oldPath, inventoryPath, reviewPath, outputPath, recordedOn] = process.argv.slice(2);
  if (!recordedOn || !/^\d{4}-\d{2}-\d{2}$/.test(recordedOn)) throw Error('Usage: node apply_public_data_review.cjs OLD_POLICY INVENTORY REVIEW OUTPUT YYYY-MM-DD');
  if (oldPath === outputPath) throw Error('Preserve the previous policy in a separate file');
  const result = applyReview(JSON.parse(fs.readFileSync(oldPath)), JSON.parse(fs.readFileSync(inventoryPath)), fs.readFileSync(reviewPath), recordedOn, reviewPath.replaceAll('\\', '/'));
  fs.writeFileSync(outputPath, JSON.stringify(result, null, 2) + '\n');
  console.log(JSON.stringify({includedSources: result.entries.filter(e => e.status === 'approved' && e.role === 'source').length,
    excludedSources: result.entries.filter(e => e.status !== 'approved' && !e.layer_id.startsWith('admin_')).length,
    ownerReviewedSources: result.entries.filter(e => e.status === 'approved' && e.approval_basis === 'owner_review').length,
    inventoryOnly: result.owner_review.inventory_only.map(r => r.dataset_name)}));
}
module.exports = {csv, applyReview};
