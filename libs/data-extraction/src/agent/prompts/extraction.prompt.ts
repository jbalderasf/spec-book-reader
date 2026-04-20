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
  sourceFile: string | null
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

## Reglas de pageClassification
- item_start: esta página inicia un nuevo item (contiene la señal de inicio)
- item_continuation: esta página continúa el item de la página anterior
- noise: solo imágenes, casi en blanco, o dibujo técnico sin datos de item
- toc: tabla de contenido/schedule
- drawing: página con dibujo técnico sin datos de item

## Formato de respuesta
Responde ÚNICAMENTE con JSON válido. Sin texto adicional. Sin markdown. Sin bloques de código.
{
  "pageClassification": "item_start|item_continuation|noise|toc|drawing",
  "completedItems": [],
  "itemEnProgreso": null
}`;
}

export function buildExtractionUserMessage(
  pageNumber: number,
  pageText: string,
  itemEnProgreso: PartialSpecbookItem | null,
  sourceFile: string,
): string {
  const parts: string[] = [];
  if (itemEnProgreso) {
    parts.push(`## Item en progreso (páginas anteriores)\n${JSON.stringify(itemEnProgreso, null, 2)}`);
  }
  parts.push(`## Página ${pageNumber}\n${pageText}`);
  if (sourceFile) {
    parts.push(`## Archivo fuente\n${sourceFile}`);
  }
  return parts.join('\n\n');
}
