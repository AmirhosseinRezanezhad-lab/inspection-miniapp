export const csvHeader = 'inspection-v1,packet';
export const maxCsvRows = 200;
export const maxCsvBytes = 2 * 1024 * 1024;

export function inspectionCsv(manifest, commands) {
  return [csvHeader, 'program,' + manifest, ...commands.map(command => 'change,' + command), ''].join('\r\n');
}
