# El Agente de Extracción — Cómo Funciona

## ¿Qué hace?

Lee un specbook de hotel (PDF convertido a páginas de texto) y extrae cada item FF&E como un objeto de datos estructurado. Un item FF&E es cualquier especificación de mobiliario, tela, iluminación, etc.

---

## El Proceso en Palabras Simples

### Paso 1 — Cargar páginas
El agente lee todos los archivos `page_N.md` del disco. Estos son la salida del paso anterior (el parser de PDF).

### Paso 2 — Limpiar texto
Cada página pasa por limpieza:
- Elimina pies de página repetitivos (firma del despacho de diseño)
- Corrige errores de OCR conocidos
- Elimina basura visual (`· ·`, separadores de columna, etc.)

### Paso 3 — Calibrar formato *(solo una vez por documento)*
El agente toma las primeras 5 páginas y le pregunta a un LLM potente:
> *"¿Cómo está estructurado este specbook? ¿Qué texto indica el inicio de un item? ¿Cómo se ve una continuación? ¿Qué páginas son ruido?"*

El LLM responde con un **descriptor de formato** — una especie de mapa del documento. Esto se guarda en disco para no repetirlo si el proceso se interrumpe.

### Paso 4 — Filtrar páginas (sin LLM)
Antes de usar el LLM costoso, el agente descarta páginas de manera automática:

| Tipo | Criterio |
|------|----------|
| `noise` | Texto muy corto (< 80 chars) o solo imágenes |
| `toc` | Tabla de contenido |
| `drawing` | Dibujo técnico sin datos de especificación |
| `valid` | Todo lo demás → pasa al LLM |

### Paso 5 — Extraer datos (por página válida)
Para cada página válida, el agente llama al LLM de extracción y le dice:
> *"Aquí está la página. Aquí está el item que venía construyendo de páginas anteriores. ¿Qué ves? ¿Empieza un nuevo item, continúa el anterior, o es ruido?"*

El LLM responde con:
- La clasificación de la página
- Items que ya están completos (listos para guardar)
- El item que sigue en construcción (si abarca más páginas)

### Paso 6 — Manejar items multi-página
Un specbook de hotel típico tiene items que ocupan 2, 3 o más páginas. El agente mantiene un "item en progreso" que se va llenando conforme llegan páginas:

```
Página 5: "ITEM 1001 — Sillón"      → item_start    → guardar como itemEnProgreso
Página 6: "cont. material, código"   → item_continuation → agregar datos al mismo item
Página 7: "ITEM 1002 — Mesa"         → item_start    → ITEM 1001 queda completo ✓
```

### Paso 7 — Finalizar
Al terminar todas las páginas, cualquier item que siga en progreso se cierra y se guarda. Se escribe el resultado final en disco.

---

## Checkpoint y Resume

Después de cada página procesada, el agente guarda su estado en disco:
- Qué items extrajo hasta ahora
- En qué página va
- El item que tiene en progreso
- El descriptor de formato ya detectado

**Si el proceso falla** (corte de luz, timeout, error de red) — al reiniciarlo, el agente:
1. Lee el checkpoint
2. Salta la calibración (ya está guardada)
3. Continúa desde la página donde se quedó

Esto es crítico porque los specbooks tienen cientos de páginas y las llamadas al LLM toman tiempo.

---

## Dos LLMs, Dos Roles

| LLM | Tarea | Por qué este modelo |
|-----|-------|---------------------|
| **Calibración** (potente, remoto) | Entender la estructura del documento | Solo se llama una vez; vale la pena usar un modelo más capaz |
| **Extracción** (local, rápido) | Extraer datos página por página | Se llama cientos de veces; velocidad y costo importan |

---

## Resultado Final

Un arreglo de objetos `SpecbookItem`, cada uno con:

```
- itemId, itemName, specType
- Cantidades por área (itemQuantityLocations)
- Fabricante y proveedor (nombre, teléfono, contacto)
- Número de modelo, dimensiones, acabado, color
- Notas, códigos, aprobaciones requeridas
- Páginas de origen (para trazabilidad)
- Detalles de tela o casegood si aplica
```

También se guardan:
- Lista de páginas que se saltaron y por qué
- Lista de errores por página (el proceso no se detiene ante errores individuales)

---

## Diagrama Visual

```
PDF ──► Python Parser ──► page_1.md ... page_N.md
                                    │
                          ┌─────────┘
                          ▼
                    [AGENTE LangGraph]
                          │
              ┌───────────┴────────────┐
              │                        │
         Cargar páginas           ¿Hay checkpoint?
              │                        │
         Limpiar texto           Sí → reanudar
              │                   desde página X
         Calibrar formato ───────────┘
         (si es nuevo)
              │
         ┌────▼────┐
         │  Para   │
         │  cada   │◄─────────────────────┐
         │  página │                      │
         └────┬────┘                      │
              │                           │
         ¿Es ruido?  Sí ──► saltar ───────┘
              │ No
              │
         LLM: extraer ──────────────────► ┘ (siguiente página)
              │
         ¿Item completo?
              │ Sí
              ▼
         Guardar SpecbookItem
              │
         Checkpoint ──► disco
              │
         (seguir hasta fin)
              │
              ▼
        items.json  ✓
```
