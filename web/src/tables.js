export function tableToCsv(table) {
  return [...table.rows].map((r) => [...r.cells].map((c) => {
    let v = (c.dataset.text ?? c.textContent).replace(/\s+/g, ' ').trim();
    // Stops spreadsheet apps running a cell as a formula.
    if (/^[=@\t]/.test(v) || (/^[+-]/.test(v) && !/^[+-]?[\d.,\s%]+$/.test(v))) v = "'" + v;
    return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
  }).join(',')).join('\r\n');
}
