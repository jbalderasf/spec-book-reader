# Estrategias de Optimización de Tokens

## El Problema Actual

Por cada página válida se hace una llamada al LLM con:

```
System prompt fijo:
  - FormatDescriptor completo (JSON, ~400 tokens)
  - ITEM_SCHEMA_SUMMARY (~300 tokens)
  - Instrucciones (~300 tokens)
  ≈ 1,000–1,500 tokens × (repetido N veces)

User message:
  - Texto de página (~500–1,500 tokens)
  - itemEnProgreso si existe (~200–800 tokens)
```

**Ejemplo concreto:** Specbook de 200 páginas, 130 válidas:
- Sistema: ~1,200 tokens × 130 = **156,000 tokens solo de overhead**
- Contenido real: ~1,000 tokens × 130 = 130,000 tokens
- Total: ~290,000 tokens por documento

---

## Estrategias de Optimización

---

### Estrategia 1 — Prompt Caching (Anthropic API)

**Qué es:** Anthropic ofrece cache de prefijos de prompt. El system prompt constante se cachea después de la primera llamada; las siguientes pagan ~10% del costo en tokens de entrada.

**Cómo aplica aquí:** El system prompt (`buildExtractionSystemPrompt`) no cambia entre páginas del mismo documento. Candidato perfecto para cache.

**Implementación:** Agregar `cache_control: { type: "ephemeral" }` al `SystemMessage`. Requiere cambiar de Ollama/OpenRouter a Claude como modelo de extracción.

```typescript
new SystemMessage({
  content: systemPrompt,
  additional_kwargs: { cache_control: { type: "ephemeral" } }
})
```

| | |
|---|---|
| **Reducción estimada** | 85–90% en tokens de sistema por página |
| **Esfuerzo** | Bajo — cambio de 5 líneas |
| **Riesgo** | Bajo |
| **Requiere** | Cambiar a Claude (Anthropic SDK) |

**Pro:** Mínimo cambio de código. Mayor impacto inmediato si se usa Claude.
**Contra:** Obliga a usar Claude como modelo de extracción. Ollama local no tiene prompt caching.

---

### Estrategia 2 — Batch de Páginas

**Qué es:** Enviar 3–5 páginas en un solo llamado al LLM en vez de una por una.

**Cómo funciona:**
```
Hoy:    página 5 → LLM → resultado
        página 6 → LLM → resultado
        página 7 → LLM → resultado

Con batch: páginas 5,6,7 → LLM → [resultado5, resultado6, resultado7]
```

El system prompt se paga una sola vez para N páginas.

**Cambios necesarios:** Modificar `ExtractPageNode` para acumular páginas, ajustar el user message para recibir múltiples páginas, ajustar el schema de respuesta del LLM a un array.

| | |
|---|---|
| **Reducción estimada** | 60–70% en tokens de sistema (batch=3) |
| **Esfuerzo** | Medio — refactor del nodo y prompts |
| **Riesgo** | Medio |
| **Limitante** | Context window del modelo |

**Pro:** Funciona con cualquier modelo. Reducción proporcional al tamaño del batch. Sin costo de infraestructura.

**Contra:** Manejo de `itemEnProgreso` multi-página se complica (¿qué pasa si un item empieza en página 2 del batch y termina en página 1 del siguiente?). Errores de una página contaminan el batch. Recuperación más difícil. Context window puede limitar batch size con páginas largas.

---

### Estrategia 3 — Biblioteca de Tipos de Documento

**Qué es:** Guardar el `FormatDescriptor` detectado junto con un identificador del tipo de documento. La próxima vez que llegue un documento del mismo tipo, reusar el descriptor sin calibrar.

**Identificadores candidatos:**
- Hash del `footerText` (altamente discriminatorio — cada firma de despacho es única)
- Hash de `itemStartSignal`
- Combinación de `knownFields[]`

**Estructura propuesta:**
```json
// ~/.config/parker/document-types.json
{
  "champalimaud-v1": {
    "fingerprint": { "footerText": "CHAMPALIMAUD DESIGN...", "itemStartSignal": "ITEM #" },
    "descriptor": { ... FormatDescriptor completo ... },
    "lastSeenAt": "2025-03-10",
    "documentsProcessed": 14
  }
}
```

**Flujo con biblioteca:**
```
Nuevo documento
  → Calibrar con LLM (primeras 5 páginas)
  → Comparar resultado contra biblioteca
    → Si match: usar descriptor guardado, confirmar con usuario (opcional)
    → Si no match: guardar como nuevo tipo
  → Proceder con extracción
```

| | |
|---|---|
| **Reducción estimada** | 1 llamada de calibración ahorrada por documento conocido |
| **Esfuerzo** | Medio |
| **Riesgo** | Bajo — calibración sigue siendo fallback |

**Pro:** Acelera documentos repetidos (mismo cliente, mismo despacho). Acumula conocimiento entre runs. Calibración de nuevos documentos entrena la biblioteca automáticamente.

**Contra:** Beneficio limitado — calibración es UNA llamada por documento (ya es barata comparada con N páginas de extracción). El ROI real está en combinar esto con Estrategia 4.

---

### Estrategia 4 — Extracción Híbrida (LLM + Regex)

**Qué es:** Usar el LLM de calibración para generar no solo un `FormatDescriptor` sino también **reglas de extracción en código** (regex patterns por campo). El LLM de extracción página-por-página se reemplaza por código puro.

**Flujo propuesto:**
```
Calibración (LLM, una vez):
  → FormatDescriptor  (ya existe)
  → ExtractionRules   (nuevo: regex por campo)
    {
      itemIdPattern: /^ITEM\s+#([\w-]+)/m,
      itemNamePattern: /^ITEM\s+#[\w-]+\s*[-—]\s*(.+)/m,
      manufacturerPattern: /MANUFACTURER:\s*(.+)/i,
      dimensionsPattern: /DIMENSIONS?:\s*(.+)/i,
      ...
    }

Extracción (código, por página):
  → Aplicar regex → extraer campos
  → Si regex falla en >30% de campos → escalar a LLM como fallback
```

| | |
|---|---|
| **Reducción estimada** | 90–95% en llamadas al LLM de extracción |
| **Esfuerzo** | Alto — nuevo tipo, nuevo nodo, fallback logic, pruebas |
| **Riesgo** | Alto |

**Pro:** Masiva reducción de costo. Extracción por código es instantánea. Determinista y auditable. Se puede guardar en biblioteca de tipos (Estrategia 3) → siguiente documento del mismo tipo: cero LLM en extracción.

**Contra:** Specbooks son altamente variables incluso dentro del mismo despacho (OCR inconsistente, cambios de versión, campos en posiciones distintas). LLM es bueno precisamente porque maneja esa variabilidad. Regex frágil ante saltos de línea de OCR, espacios extra, columnas mal alineadas. Requiere lógica de fallback robusta. La calidad de las reglas generadas depende del LLM de calibración.

---

### Estrategia 5 — Two-Pass: Boundary Detection + Batch Extraction

**Qué es:** Separar el problema en dos pasadas independientes.

**Pasada 1 — Detección de límites (modelo pequeño/barato):**
- Un modelo ligero lee cada página solo para responder: `¿Es este el inicio de un nuevo item? ¿Continuación? ¿Ruido?`
- No extrae datos. Solo clasifica.
- Prompt: 200 tokens. Respuesta: 1 token (`start/cont/noise/toc`).

**Pasada 2 — Extracción por item (no por página):**
- Una vez conocidos los límites, se agrupa todas las páginas de un item
- Se envía el item completo (todas sus páginas juntas) al LLM de extracción
- Un solo llamado por item en vez de un llamado por página

```
Item FF-1001: páginas 12, 13, 14
→ Un solo llamado con texto de páginas 12+13+14
→ LLM extrae item completo de una vez
```

| | |
|---|---|
| **Reducción estimada** | 50–80% según promedio de páginas por item |
| **Esfuerzo** | Alto — rediseño del grafo, dos nuevos nodos |
| **Riesgo** | Medio |

**Pro:** Contexto completo del item para extracción → mejor calidad. Pasada 1 muy barata. Si un specbook tiene promedio de 3 páginas por item: 130 páginas → ~43 llamadas de extracción.

**Contra:** Requiere que Pasada 1 sea muy confiable (errores de boundary = items mal cortados). Pasada 1 sigue siendo N llamadas (aunque baratas). Más complejo de implementar y de reanudar con checkpoint.

---

## Resumen Comparativo

| Estrategia | Reducción tokens | Esfuerzo | Riesgo | Calidad extracción |
|------------|-----------------|----------|--------|-------------------|
| **1. Prompt Caching** | ~85% en system | Bajo | Bajo | Sin cambio |
| **2. Batch de páginas** | ~65% en system (batch=3) | Medio | Medio | Sin cambio |
| **3. Biblioteca de tipos** | ~1 llamada por doc | Medio | Bajo | Sin cambio |
| **4. Regex híbrido** | ~90% total | Alto | Alto | Puede bajar |
| **5. Two-pass** | ~60–80% total | Alto | Medio | Puede subir |

---

## Recomendación

**Corto plazo (bajo riesgo, alto impacto):**
1. **Estrategia 1** si se migra a Claude como modelo de extracción — costo mínimo de implementación, ahorro inmediato del 85% en overhead de sistema.
2. **Estrategia 2** (batch=3) si se queda en Ollama/OpenRouter — reduce llamadas y overhead sin cambiar el modelo.

**Mediano plazo:**
3. **Estrategia 3** (biblioteca de tipos) combinada con calibración — base para la siguiente optimización.
4. **Estrategia 5** (two-pass) si la calidad actual es buena — el two-pass puede incluso mejorar la extracción al darle al LLM el item completo.

**No recomendado ahora:**
- **Estrategia 4** (regex) — el costo de mantenimiento y fragilidad ante variabilidad de OCR supera el ahorro, especialmente si se tienen otros caminos de bajo riesgo disponibles.

---

## El Caso de Prompt Caching en Detalle

Vale la pena expandir por qué es la mejor primera opción.

El system prompt de extracción tiene estas secciones invariantes entre páginas:
- `FormatDescriptor` → fijo para todo el documento
- `ITEM_SCHEMA_SUMMARY` → nunca cambia
- Instrucciones → nunca cambian

Solo el user message cambia (página + itemEnProgreso).

Con Anthropic prompt caching, el cache vive 5 minutos y se renueva en cada hit. Un documento de 200 páginas procesado en < 5 min: **solo 1 pago completo del system prompt**, el resto al 10%.

```
Sin cache:  1,200 tokens × 130 páginas = 156,000 tokens de sistema
Con cache:  1,200 tokens + (120 tokens × 129 páginas) = 16,680 tokens efectivos

Ahorro: ~89%
```
