export interface SamplePdfOptions {
  invoiceNumber: string;
  vendorName: string;
  poNumber: string;
  totalFormatted: string;
  status: string;
  lines?: string[];
}

function escapePdfText(input: string): string {
  return input.replace(/\\/g, '\\\\').replace(/\(/g, '\\(').replace(/\)/g, '\\)');
}

export function generateSampleInvoicePdf(opts: SamplePdfOptions): Uint8Array {
  const textLines = [
    `COMMERCIAL INVOICE: ${opts.invoiceNumber}`,
    `Vendor: ${opts.vendorName}`,
    `Purchase Order: ${opts.poNumber}`,
    `Total Amount: ${opts.totalFormatted}`,
    `Workflow Status: ${opts.status}`,
    ...(opts.lines ?? [])
  ];

  const streamOps = [
    'BT',
    '/F1 14 Tf',
    '50 750 Td',
    `(${escapePdfText(textLines[0])}) Tj`,
    '/F1 11 Tf',
    ...textLines.slice(1).map((line) => `0 -22 Td (${escapePdfText(line)}) Tj`),
    'ET'
  ].join('\n');

  const encoder = new TextEncoder();
  const objects = [
    '1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n',
    '2 0 obj\n<< /Type /Pages /Kids [3 0 R] /Count 1 >>\nendobj\n',
    '3 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>\nendobj\n',
    `4 0 obj\n<< /Length ${encoder.encode(streamOps).length} >>\nstream\n${streamOps}\nendstream\nendobj\n`,
    '5 0 obj\n<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>\nendobj\n'
  ];

  let pdf = '%PDF-1.4\n';
  const offsets: number[] = [];
  for (const obj of objects) {
    offsets.push(encoder.encode(pdf).length);
    pdf += obj;
  }

  const xrefOffset = encoder.encode(pdf).length;
  pdf += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) {
    pdf += `${String(offset).padStart(10, '0')} 00000 n \n`;
  }
  pdf += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xrefOffset}\n%%EOF\n`;

  return encoder.encode(pdf);
}
