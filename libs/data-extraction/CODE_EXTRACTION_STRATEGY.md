# Estrategia: Calibración → Reglas de Código → Extracción Sin LLM

## La Idea Central

Extender la calibración para que el LLM no solo describa el formato en lenguaje natural (`FormatDescriptor`) sino que también genere **reglas de extracción ejecutables**. El resto del documento se procesa con esas reglas — sin LLM por página.

```
Hoy:
  Calibración (LLM, 1 vez) → FormatDescriptor
  Extracción  (LLM, N veces) → SpecbookItem por página

Propuesto:
  Calibración (LLM, 1 vez) → FormatDescriptor + ExtractionRules
  Extracción  (código, N veces) → SpecbookItem por página
  Fallback    (LLM, solo páginas que fallen) → SpecbookItem
```

---

## Dos Sabores

### Sabor A — LLM Genera Regex (reglas estructuradas)

El LLM devuelve un objeto JSON con patrones de regex por campo:

```json
{
  "boundary": {
    "itemStart": "^ITEM\\s+#[\\w-]+",
    "itemEnd": "(?=^ITEM\\s+#|\\Z)"
  },
  "classification": {
    "noise": ["^\\s*$", "^Page \\d+ of \\d+$"],
    "toc": ["SCHEDULE OF", "TABLE OF CONTENTS"]
  },
  "fields": {
    "itemId":          { "pattern": "^ITEM\\s+#([\\w-]+)",            "flags": "m"  },
    "itemName":        { "pattern": "^ITEM\\s+#[\\w-]+\\s*[-—]\\s*(.+)", "flags": "m" },
    "manufacturer.name":{ "pattern": "MANUFACTURER:\\s*(.+)",          "flags": "i"  },
    "manufacturer.phone":{ "pattern": "TEL(?:EPHONE)?:\\s*([\\d\\s+()-]+)", "flags": "i" },
    "modelNumber":     { "pattern": "MODEL(?:\\s+NO\\.?)?:\\s*([\\w-]+)", "flags": "i" },
    "dimensions":      { "pattern": "DIM(?:ENSIONS?)?:\\s*(.+)",       "flags": "i"  },
    "colorFinish":     { "pattern": "(?:COLOR|FINISH):\\s*(.+)",       "flags": "i"  },
    "description":     { "pattern": "DESCRIPTION:\\s*([\\s\\S]+?)(?=\\n[A-Z]+:|$)", "flags": "i" }
  }
}
```

Un motor de código fijo (`RegexExtractorEngine`) aplica estas reglas a cada página.

---

### Sabor B — LLM Genera Código (función ejecutable)

El LLM devuelve una función TypeScript como string:

```typescript
// Generado por LLM durante calibración
function extractPage(pageText: string, itemEnProgreso: PartialSpecbookItem | null): LLMPageOutput {
  const startMatch = pageText.match(/^ITEM\s+#([\w-]+)\s*[-—]\s*(.+)/m);
  if (startMatch) {
    const item: PartialSpecbookItem = {
      itemId: startMatch[1],
      itemName: startMatch[2].trim(),
      manufacturer: { name: extractField(pageText, /MANUFACTURER:\s*(.+)/i) },
      ...
    };
    return {
      pageClassification: 'item_start',
      completedItems: itemEnProgreso ? [itemEnProgreso as SpecbookItem] : [],
      itemEnProgreso: item
    };
  }
  // ... continuación, noise, etc.
}
```

Se guarda como archivo `.js` en el checkpoint, se carga con `require()` o `new Function()`.

---

## Análisis Comparativo

| Criterio | Sabor A (Regex JSON) | Sabor B (Código) |
|---|---|---|
| Seguridad | Alta — solo datos, sin ejecución arbitraria | Baja — `eval`/`new Function` con output de LLM |
| Debuggabilidad | Alta — patrones legibles en JSON | Media — código generado es difícil de auditar |
| Fragilidad OCR | Media — regex no maneja artefactos bien | Media-Alta — LLM puede escribir código frágil |
| Calidad del output | Determinista | Depende de la calidad del código generado |
| Esfuerzo implementación | Medio — motor de regex fijo + nuevo prompt | Alto — sandbox, validación, fallback, tests |
| LLM puede mentir | Solo en patrones → fácil de detectar y corregir | En lógica → fallo silencioso, difícil de detectar |
| Guardable en biblioteca | Sí — JSON serializable | Sí — pero riesgo de ejecutar código stale |

**Recomendación: Sabor A**. El Sabor B introduce un vector de fallo nuevo (LLM genera código incorrecto que pasa silenciosamente) sin ventaja real sobre Sabor A.

---

## El Problema de OCR con Regex

Este es el riesgo principal. OCR produce variaciones no predecibles:

```
Documento real     → OCR puede producir
─────────────────────────────────────────
"ITEM #FF-1001"   → "lTEM #FF-1001"      (I vs l)
"MANUFACTURER:"   → "MANUFACTU RER:"     (espacio dentro)
"12 EA"           → "l2 EA"              (1 vs l)
"—"               → "-", "–", "—"        (distintos guiones)
"TEL: 555-0100"   → "TEL:555-0100"       (sin espacio)
"Description:"    → "Descri ption:"      (salto de línea en medio)
```

Regex puede mitigar con flags y patrones más permisivos, pero no elimina el problema. La solución: **scoring de confianza**.

---

## Arquitectura Propuesta

### 1. Nuevo output de calibración: `ExtractionRules`

```typescript
interface ExtractionRules {
  version: number;
  generatedAt: string;
  boundary: {
    itemStart: string;     // regex string
    continuation: string;  // regex string
  };
  classification: {
    noise: string[];       // regex strings
    toc: string[];
    drawing: string[];
  };
  fields: Record<string, FieldRule>;
  requiredFields: string[];  // campos que DEBEN estar para considerar extracción exitosa
}

interface FieldRule {
  pattern: string;    // regex string
  flags: string;      // 'i', 'm', 'im', etc.
  group: number;      // capture group a usar (default: 1)
  multiline?: boolean;
  nested?: string;    // si el campo es nested (ej: 'manufacturer.name')
}
```

### 2. `RegexExtractorEngine` (nuevo servicio)

```typescript
@Injectable()
class RegexExtractorEngine {
  extract(pageText: string, rules: ExtractionRules, itemEnProgreso: PartialSpecbookItem | null): {
    output: LLMPageOutput;
    confidence: number;    // 0.0 – 1.0
    failedFields: string[];
  }
}
```

**Confidence score:**
```
requiredFieldsFound / requiredFields.length × 0.7
+ optionalFieldsFound / totalFields.length × 0.3
= confidence score

Si confidence >= 0.65 → aceptar resultado del engine
Si confidence < 0.65  → escalar a LLM (fallback)
```

### 3. `ExtractPageNode` modificado

```typescript
// Nueva lógica en ExtractPageNode
if (this.regexEngine && state.extractionRules) {
  const { output, confidence } = this.regexEngine.extract(page.cleanText, state.extractionRules, state.itemEnProgreso);
  
  if (confidence >= CONFIDENCE_THRESHOLD) {
    return buildResult(output);   // sin LLM
  }
  // confidence baja → fallback al LLM actual
}
// LLM path (existente, sin cambios)
```

### 4. Biblioteca de tipos de documento

```
{jobOutputPath}/../.extraction-library/
  champalimaud-v1.json     ← fingerprint + FormatDescriptor + ExtractionRules
  marzipan-v2.json
  broadway-v1.json
```

**Fingerprint** = hash de: `footerText + itemStartSignal + knownFields.sort().join()`

**Flujo con biblioteca:**
```
Nuevo documento
  → Calibrar con LLM (5 páginas) → FormatDescriptor
  → Calcular fingerprint
  → ¿Existe en biblioteca?
    SÍ → cargar ExtractionRules guardadas → skip generación de reglas
    NO → llamar LLM segunda vez con más páginas (10) → generar ExtractionRules → guardar
  → Proceder con extracción por código
```

---

## Flujo Completo del Agente (modificado)

```
START
  ↓
loadPages
  ↓
preprocessPages
  ↓
calibrateFormat                ← sin cambios
  ↓
generateExtractionRules        ← NUEVO NODO
  (si fingerprint en biblioteca → cargar rules guardadas, skip LLM)
  (si no → LLM genera ExtractionRules, guardar en biblioteca)
  ↓
filterPage                     ← sin cambios (heurística)
  ↓
extractPage (con engine)       ← MODIFICADO
  ├─ RegexEngine → confidence >= 0.65 → resultado directo
  └─ confidence < 0.65 → LLM fallback (path actual)
  ↓
finalizeItems                  ← sin cambios
  ↓
END
```

---

## Reducción de Tokens Esperada

Asumiendo:
- 200 páginas, 130 válidas
- 80% de páginas con confidence alta (regex funciona)
- 20% caen a LLM fallback

```
Hoy:
  130 llamadas LLM × 1,200 tokens sistema = 156,000 tokens sistema
  130 llamadas LLM × 1,000 tokens página  = 130,000 tokens contenido
  Total: ~286,000 tokens

Con estrategia (80/20):
  1 llamada extra en calibración para generar rules: ~4,000 tokens
  26 llamadas LLM fallback × 1,200 tokens sistema  = 31,200 tokens
  26 llamadas LLM fallback × 1,000 tokens página   = 26,000 tokens
  Total: ~61,200 tokens

Ahorro: ~79%

Documentos conocidos (biblioteca hit, segundo documento mismo tipo):
  0 llamadas calibración/rules
  26 llamadas LLM fallback
  Total: ~57,200 tokens

Ahorro acumulado vs hoy: ~80%
```

---

## Pros y Contras Finales

### Pros

- **~80% reducción de tokens** en documentos con formatos consistentes
- **Velocidad**: regex es instantáneo vs 2–5 seg por página con LLM
- **Biblioteca se acumula**: a medida que más documentos se procesan, más tipos conocidos, más páginas pasan por código
- **Fallback transparente**: calidad no baja — páginas difíciles siguen usando LLM
- **Determinista y auditable**: las reglas son JSON legible, se pueden revisar y corregir manualmente
- **Sin vendor lock-in**: no depende de un modelo específico
- **Checkpoint compatible**: `extractionRules` se agrega al estado existente sin cambios de arquitectura

### Contras

- **OCR fragilidad**: regex no maneja variaciones inesperadas bien. El threshold de confianza mitiga pero no elimina el problema
- **Esfuerzo de implementación**: nuevo nodo, nuevo servicio, nuevo campo de estado, prompt de calibración extendido, lógica de biblioteca
- **Calidad del prompt de calibración importa más**: si el LLM genera reglas malas en la calibración, el 80% de páginas se extrae mal en silencio (depende del threshold)
- **Threshold es un parámetro frágil**: 0.65 puede ser muy permisivo o muy estricto según el documento. Necesita ajuste por tipo o documentos de prueba
- **Multi-page item assembly**: la lógica de `itemEnProgreso` (combinar campos de páginas anteriores con nuevos) es difícil de expresar en regex — esta parte probablemente sigue necesitando LLM o lógica compleja en el engine
- **Primera vez de un tipo de documento**: no hay ahorro. El beneficio está en documentos recurrentes

---

## Qué No Cambia

- `FilterPageNode` — heurística ya es código, sin cambios
- `FinalizeItemsNode` — sin cambios
- `CheckpointService` — solo agrega `extractionRules` a lo que persiste
- `CalibrateFormatNode` — se extiende, no se reemplaza
- Todos los tipos existentes — `ExtractionRules` se agrega como tipo nuevo

---

## Veredicto

Vale la pena si:
- Se procesan múltiples documentos del mismo despacho de diseño (recurrencia alta)
- Los specbooks del mismo cliente tienen formato consistente entre versiones
- Se tiene tiempo para implementar el motor + afinar el threshold

No vale tanto si:
- Cada documento es de un cliente/formato diferente (biblioteca nunca acumula)
- Los documentos tienen OCR de baja calidad (regex falla más, fallback más frecuente)
