import type { FormatDescriptor, PartialSpecbookItem } from '../types/extraction.types';

const ITEM_SCHEMA_SUMMARY = `
SpecbookItem {
  itemId: string | null,
  itemName: string,
  specType: 'fixture'|'fabric'|'casegood'|'lighting'|'drapery'|'seating'|'mirror'|'miscellaneous',
  projectName: string,
  projectNumber: string | null,
  areaName: string | null,
  issueDate: string | null,  // ISO 8601 o null
  status: 'Issued'|'Revised'|'In Progress'|null,
  statusDate: string | null,
  revisions: string | null,
  preparedBy: string | null,
  designFirm: string | null,
  itemQuantity: string | null,
  itemQuantityLocations: { [roomType: string]: number } | null,
  scheduleCategory: string | null,
  manufacturer: { name, address, phone, fax, contact, email, web } | null,
  source: { name, address, phone, fax, contact, email, web } | null,
  modelNumber: string | null,
  modelName: string | null,
  description: string | null,
  dimensions: string | null,
  colorFinish: string | null,
  notes: string | null,
  codes: string | null,
  references: [{ itemId, modelNumber, label }],
  requiredApprovals: string[],
  instructions: string[],
  fabric: { patternNumber, patternName, color, width, repeat, content, durability, groundcloth, railroad, fireRating, backing, finish, soilStainTreatment, totalQty, areaQty, bulkQty } | null,
  casegood: { finish, edgeDetail, baseMaterialFinish, comColDetails } | null,
  pages: number[],
  sourceFile: string | null,
  // Budget fields — extraer cuando aparezcan en el spec
  controlNo: string | null,        // número de control del item (solo dígitos, máx 8)
  alphaControlNo: string | null,   // sufijo alfanumérico del control (máx 5 chars)
  uomCode: string | null,          // unidad de medida: "EA", "LF", "SF", "PR", etc.
  unitPrice: number | null,        // precio unitario
  specPrice: number | null,        // precio de lista del spec/catálogo
  currencyCode: string | null,     // código ISO 4217 (ej. "USD")
  lineItemInstruction: string | null, // instrucciones especiales del item
  leadTime: string | null,         // tiempo de entrega en semanas ("0"–"99")
  freight: boolean,                // incluye flete (default true)
  taxable: boolean,                // sujeto a impuesto (default true)
  purchaseFee: boolean,            // aplica tarifa de compra (default true)
  allowance: boolean,              // es allowance (default false)
  commodityHint: string | null,    // tipo de categoría: "FF&E", "OS&E", etc.
  confidence: number               // confianza de extracción 0.0–1.0
}`;

export function buildExtractionSystemPrompt(formatDescriptor: FormatDescriptor): string {
  return `Eres un extractor de datos de especificaciones FF&E hoteleras.

## Descriptor de formato detectado
${JSON.stringify(formatDescriptor, null, 2)}

## Esquema de salida de item
${ITEM_SCHEMA_SUMMARY}

## Instrucciones de extracción
- Analiza el texto de la página y clasifícala PRIMERO antes de extraer datos
- Si itemEnProgreso no es null, es el fragmento del item de la página anterior; continúa completándolo
- Un item está completo cuando detectas su señal de fin: "${formatDescriptor.itemEndSignal}"
- Al detectar un nuevo item (señal: "${formatDescriptor.itemStartSignal}"), el item previo queda completo
- NUNCA inventes datos. Campo no visible en la página = null
- El texto "${formatDescriptor.footerText}" es pie de firma, NO es dato del item — ignóralo
- Artefactos a ignorar: ${JSON.stringify(formatDescriptor.ocrArtifacts)}
- TBC / TBD / TO BID = null en extracción
- Si manufacturer y source son idénticos, duplica los datos (son válidos como duplicados)
- items con itemId null son válidos (specs en desarrollo)
- El campo pages[] debe incluir el número de página ACTUAL (1-based) más los de itemEnProgreso

## Instrucciones de batch
- Se te envían una o más páginas consecutivas del documento
- Extrae TODOS los items que aparezcan en el batch
- Si detectas la señal de inicio de un nuevo item, el item previo queda completo — inclúyelo en completedItems
- El itemEnProgreso al final del batch es el último item incompleto (puede abarcar páginas del siguiente batch)
- Las páginas ya fueron filtradas — todas contienen datos relevantes

## Formato de respuesta
Responde ÚNICAMENTE con JSON válido. Sin texto adicional. Sin markdown. Sin bloques de código.
{
  "completedItems": [],
  "itemEnProgreso": null
}`;
}

export function buildBatchExtractionUserMessage(
  pages: Array<{ pageNumber: number; pageText: string }>,
  itemEnProgreso: PartialSpecbookItem | null,
  sourceFile: string,
): string {
  const parts: string[] = [];

  if (itemEnProgreso) {
    parts.push(`## Item en progreso (páginas anteriores)\n${JSON.stringify(itemEnProgreso, null, 2)}`);
  }

  const pagesSection = pages
    .map(({ pageNumber, pageText }) => `=== PÁGINA ${pageNumber} ===\n${pageText}`)
    .join('\n\n---\n\n');
  parts.push(`## Páginas del batch\n${pagesSection}`);

  if (sourceFile) {
    parts.push(`## Archivo fuente\n${sourceFile}`);
  }

  return parts.join('\n\n');
}
