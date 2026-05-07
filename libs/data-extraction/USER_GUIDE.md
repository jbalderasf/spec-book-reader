# data-extraction — Guía de Usuario

## ¿Para qué sirve?

Esta librería toma un specbook hotelero (ya convertido a páginas de texto por el PDF parser) y extrae automáticamente cada item FF&E en formato estructurado: mobiliario, telas, iluminación, casegoods, etc.

No necesitas configurar nada para correrlo — el sistema lo invoca automáticamente como parte del pipeline después de procesar el PDF.

---

## Cómo se activa

El proceso completo se inicia desde la CLI:

```bash
npx nest start cli -- read-specbook <ruta-al-pdf>
```

El sistema hace todo solo:
1. Convierte el PDF a páginas markdown (Python)
2. Extrae los items FF&E con esta librería (LLM)
3. Guarda los resultados en disco

---

## Dónde quedan los resultados

```
{directorio-de-salida}/
├── pages/               ← páginas del PDF (paso anterior)
├── extraction/
│   ├── items.json       ← AQUÍ están los items extraídos
│   ├── errors.json      ← páginas con error de extracción
│   ├── format_descriptor.json  ← cómo el sistema entendió el documento
│   └── checkpoint.json  ← estado del proceso (para reanudar si falla)
└── logs/
    └── agent-trace.log  ← log detallado de llamadas al LLM
```

---

## El archivo items.json

Cada item tiene esta forma:

```json
{
  "itemId": "FF-1001",
  "itemName": "Sillón de Lobby",
  "specType": "seating",
  "projectName": "Hotel Grand Bay",
  "projectNumber": "PRJ-2024-045",
  "areaName": "Lobby Principal",
  "issueDate": "2024-03-15",
  "status": "Issued",
  "itemQuantity": "12",
  "itemQuantityLocations": {
    "Lobby": 8,
    "Bar": 4
  },
  "manufacturer": {
    "name": "Baker Furniture",
    "phone": "1-800-555-0100",
    "contact": "John Smith"
  },
  "modelNumber": "BK-2240",
  "dimensions": "32\"W x 34\"D x 33\"H",
  "colorFinish": "Brass Antique",
  "description": "Sillón tapizado con estructura de madera, patas en latón antiguo",
  "notes": "Requiere aprobación de cliente antes de orden",
  "pages": [12, 13]
}
```

### Tipos de items (`specType`)

| Valor | Descripción |
|-------|-------------|
| `fixture` | Accesorios fijos |
| `fabric` | Telas y textiles |
| `casegood` | Muebles de madera/gabinetes |
| `lighting` | Iluminación |
| `drapery` | Cortinas y drapeados |
| `seating` | Sillas, sillones, sofás |
| `mirror` | Espejos |
| `miscellaneous` | Otros |

---

## Si el proceso se interrumpe

No hay problema. El sistema guarda un checkpoint después de cada página. Al volver a correr el mismo comando con el mismo PDF, detecta automáticamente el checkpoint y continúa desde donde se quedó — sin re-procesar lo que ya hizo.

---

## Errores de extracción

Algunos errores son normales, especialmente en:
- Páginas con OCR de mala calidad
- Items sin ID definido (especificaciones en desarrollo)
- Páginas con formato muy inusual

Estos se guardan en `errors.json` con el número de página y el mensaje. El proceso **no se detiene** — continúa con las páginas siguientes.

```json
[
  {
    "page": 47,
    "message": "JSON parse error after 2 attempts",
    "raw": "..."
  }
]
```

Si `errors.json` tiene muchos errores, puede indicar que el modelo de extracción necesita ajuste o que el documento tiene un formato muy atípico.

---

## Variables de entorno relevantes

```env
# Redis (requerido para el pipeline completo)
REDIS_HOST=localhost
REDIS_PORT=6379

# Converter de PDF — afecta el paso previo a la extracción
PDF_CONVERTER_TYPE=markitdown    # pdf-to-md | markitdown

# Modelos LLM — calibración (una sola llamada por documento)
CALIBRATE_LLM_PROVIDER=openrouter    # openrouter | ollama | claude
CALIBRATE_LLM_MODEL=nvidia/nemotron-3-super-120b-a12b:free

# Modelos LLM — extracción (una llamada por batch de páginas)
EXTRACT_LLM_PROVIDER=ollama          # openrouter | ollama | claude
EXTRACT_LLM_MODEL=llama3.2
EXTRACT_BATCH_SIZE=1                 # páginas por llamada al LLM

# Rango de páginas (opcional)
# Si no se define, se procesan todas las páginas del documento
# EXTRACT_PAGE_RANGES=1-50,80-100
```

El modelo de **calibración** solo se llama una vez por documento (detecta el formato). El de **extracción** se llama por cada batch de páginas válidas — por defecto corre localmente con Ollama para mayor velocidad.

Los rangos de páginas también se pueden pasar directamente desde la CLI o el endpoint, sobreescribiendo el `.env`:

```bash
npx nest start cli -- read-specbook /ruta/al.pdf --page-ranges "1-50,80-100"
```

---

## Preguntas frecuentes

**¿Cuánto tarda?**
Depende del tamaño del documento y el modelo de extracción. Con Ollama local, ~2-5 segundos por página. Un specbook de 200 páginas puede tardar 10-20 minutos.

**¿Qué pasa si un item abarca varias páginas?**
El sistema lo maneja automáticamente. Un item puede abarcar 2, 3 o más páginas y se consolida en un solo objeto.

**¿Qué hace con páginas en blanco o de tabla de contenido?**
Las detecta y las salta sin llamar al LLM, lo que acelera el proceso.

**¿Los datos son exactos?**
El sistema extrae solo lo que está explícitamente en el documento — nunca inventa datos. Campos no visibles quedan como `null`. TBC/TBD/TO BID también se guardan como `null`.

**¿Puedo ver el progreso?**
Sí — la CLI muestra una barra de progreso en tiempo real con el número de página actual.
