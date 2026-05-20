# Manual de Integración — InternalMVCCore

Guía de implementación del cliente .NET para el agente Specbook AI.

## Índice

1. [Configuración y dependencias](#1-configuración-y-dependencias)
2. [Modelos C#](#2-modelos-c)
3. [Registro del HttpClient](#3-registro-del-httpclient)
4. [SpecbookRepositoryController](#4-specbookrepositorycont roller)
5. [Vista modal del repositorio](#5-vista-modal-del-repositorio)
6. [Vista de revisión](#6-vista-de-revisión)
7. [Modificación de Specbook.cshtml](#7-modificación-de-specbookcshtml)
8. [JavaScript — WebSocket y lógica UI](#8-javascript--websocket-y-lógica-ui)
9. [Variables de entorno y configuración](#9-variables-de-entorno-y-configuración)

---

## 1. Configuración y dependencias

### 1.1 `appsettings.json`

```json
{
  "AgentSettings": {
    "BaseUrl": "http://localhost:4101",
    "ApiKey": "your-secret-api-key"
  }
}
```

### 1.2 NuGet packages requeridos

```xml
<!-- Ya incluidos en proyectos ASP.NET Core modernos -->
<!-- Microsoft.AspNetCore.Http -->
<!-- System.Net.Http.Json -->
```

No se requieren paquetes adicionales.

---

## 2. Modelos C#

Crear en `InternalMVCCore/Models/SpecbookRepository/`.

### 2.1 `AgentFileModel.cs`

```csharp
namespace InternalMVCCore.Models.SpecbookRepository
{
    public class AgentFileModel
    {
        public string FileId { get; set; }
        public string UserId { get; set; }
        public string OriginalName { get; set; }
        public string Status { get; set; }   // pending | processing | completed | failed
        public int Progress { get; set; }
        public int? ItemCount { get; set; }
        public DateTime CreatedAt { get; set; }
        public DateTime? CompletedAt { get; set; }
        public string ErrorMessage { get; set; }
    }
}
```

### 2.2 `AgentFileListResponse.cs`

```csharp
namespace InternalMVCCore.Models.SpecbookRepository
{
    public class AgentFileListResponse
    {
        public string UserId { get; set; }
        public List<AgentFileModel> Files { get; set; } = new();
    }
}
```

### 2.3 `AgentUploadResponse.cs`

```csharp
namespace InternalMVCCore.Models.SpecbookRepository
{
    public class AgentUploadResponse
    {
        public string FileId { get; set; }
        public string UserId { get; set; }
        public string OriginalName { get; set; }
        public string Status { get; set; }
        public DateTime CreatedAt { get; set; }
    }
}
```

### 2.4 `AgentFileStatusResponse.cs`

```csharp
namespace InternalMVCCore.Models.SpecbookRepository
{
    public class AgentFileStatusResponse
    {
        public string FileId { get; set; }
        public string Status { get; set; }
        public int Progress { get; set; }
        public string Stage { get; set; }   // queued | reading_pdf | extracting_items | validating | saving | done
        public string Message { get; set; }
    }
}
```

### 2.5 `ExtractedItemModel.cs`

Mapea el JSON de extracción del agente (§6 del plan de integración).

```csharp
namespace InternalMVCCore.Models.SpecbookRepository
{
    public class ExtractedItemModel
    {
        public string Description { get; set; }
        public string ReferenceNo { get; set; }
        public string ReferenceNo2 { get; set; }
        public decimal Quantity { get; set; }
        public string UomCode { get; set; }
        public double UnitPrice { get; set; }
        public double? SpecPrice { get; set; }
        public string CurrencyCode { get; set; }
        public string ControlNo { get; set; }
        public string AlphaControlNo { get; set; }
        public string LineItemInstruction { get; set; }
        public bool Freight { get; set; }
        public bool Taxable { get; set; }
        public bool PurchaseFee { get; set; }
        public bool Allowance { get; set; }
        public string LeadTime { get; set; }
        public string CommodityHint { get; set; }
        public List<int> PageReferences { get; set; } = new();
        public double Confidence { get; set; }
        public string Notes { get; set; }
    }
}
```

### 2.6 `ExtractionResultResponse.cs`

```csharp
namespace InternalMVCCore.Models.SpecbookRepository
{
    public class ExtractionResultResponse
    {
        public string FileId { get; set; }
        public string SourceFile { get; set; }
        public DateTime? ExtractedAt { get; set; }
        public int? PageCount { get; set; }
        public int ItemCount { get; set; }
        public List<ExtractedItemModel> Items { get; set; } = new();
    }
}
```

### 2.7 `ReviewItemModel.cs`

ViewModel que combina item extraído + campos asignados por el usuario en la vista de revisión.

```csharp
namespace InternalMVCCore.Models.SpecbookRepository
{
    public class ReviewItemModel
    {
        // Campos extraídos (pre-populados)
        public string Description { get; set; }
        public string ReferenceNo { get; set; }
        public string ReferenceNo2 { get; set; }
        public decimal Quantity { get; set; }
        public string UomCode { get; set; }
        public double UnitPrice { get; set; }
        public double? SpecPrice { get; set; }
        public string CurrencyCode { get; set; }
        public string ControlNo { get; set; }
        public string AlphaControlNo { get; set; }
        public string LineItemInstruction { get; set; }
        public bool Freight { get; set; } = true;
        public bool Taxable { get; set; } = true;
        public bool PurchaseFee { get; set; } = true;
        public bool Allowance { get; set; }
        public string LeadTime { get; set; }
        public string CommodityHint { get; set; }
        public double Confidence { get; set; }
        public List<int> PageReferences { get; set; } = new();
        public string Notes { get; set; }

        // Campos que asigna el usuario en revisión
        public double RoomId { get; set; }
        public int? CommodityId { get; set; }
        public int? CommodityId2 { get; set; }
        public decimal? VendorId { get; set; }
        public decimal? ShipToAddressId { get; set; }
        public List<double> GroupingCodesId { get; set; } = new();

        public bool NeedsReview => Confidence < 0.7;
        public bool IsComplete => RoomId > 0;
    }
}
```

### 2.8 `ReviewViewModel.cs`

```csharp
namespace InternalMVCCore.Models.SpecbookRepository
{
    public class ReviewViewModel
    {
        public string FileId { get; set; }
        public int BudgetId { get; set; }
        public string SourceFile { get; set; }
        public List<ReviewItemModel> Items { get; set; } = new();

        // Catálogos del presupuesto
        public IEnumerable<SelectListItem> RoomTypes { get; set; }
        public IEnumerable<SelectListItem> UnitOfMeasures { get; set; }
        public IEnumerable<SelectListItem> Currencies { get; set; }
        public IEnumerable<SelectListItem> Commodities { get; set; }
        public IEnumerable<SelectListItem> GroupingCodes { get; set; }
    }
}
```

### 2.9 `ImportItemsRequest.cs`

```csharp
namespace InternalMVCCore.Models.SpecbookRepository
{
    public class ImportItemsRequest
    {
        public int BudgetId { get; set; }
        public List<ReviewItemModel> Items { get; set; } = new();
    }

    public class ImportItemsResult
    {
        public int Total { get; set; }
        public int Saved { get; set; }
        public int Failed { get; set; }
        public List<ImportItemError> Errors { get; set; } = new();
    }

    public class ImportItemError
    {
        public int Index { get; set; }
        public string Description { get; set; }
        public string Error { get; set; }
    }
}
```

---

## 3. Registro del HttpClient

En `Program.cs`, registrar el cliente tipado del agente:

```csharp
// Program.cs

builder.Services.AddHttpClient("SpecbookAgent", client =>
{
    var baseUrl = builder.Configuration["AgentSettings:BaseUrl"];
    var apiKey  = builder.Configuration["AgentSettings:ApiKey"];

    client.BaseAddress = new Uri(baseUrl!);
    client.DefaultRequestHeaders.Add("Authorization", $"Bearer {apiKey}");
    client.Timeout = TimeSpan.FromMinutes(2);
});
```

---

## 4. SpecbookRepositoryController

Crear `InternalMVCCore/Controllers/SpecbookRepositoryController.cs`.

```csharp
using System.Net.Http.Headers;
using System.Text.Json;
using System.Text.Json.Serialization;
using Microsoft.AspNetCore.Mvc;
using InternalMVCCore.Models.SpecbookRepository;

namespace InternalMVCCore.Controllers
{
    [Route("[controller]")]
    public class SpecbookRepositoryController : Controller
    {
        private readonly IHttpClientFactory _httpClientFactory;
        private readonly ILogger<SpecbookRepositoryController> _logger;

        private static readonly JsonSerializerOptions _jsonOpts = new()
        {
            PropertyNamingPolicy = JsonNamingPolicy.SnakeCaseLower,
            DefaultIgnoreCondition = JsonIgnoreCondition.WhenWritingNull,
        };

        public SpecbookRepositoryController(
            IHttpClientFactory httpClientFactory,
            ILogger<SpecbookRepositoryController> logger)
        {
            _httpClientFactory = httpClientFactory;
            _logger = logger;
        }

        private string UserId => SystemUser.UserID.ToString();

        private HttpClient Agent => _httpClientFactory.CreateClient("SpecbookAgent");

        // GET /SpecbookRepository/Files
        [HttpGet("Files")]
        public async Task<IActionResult> Files()
        {
            var response = await Agent.GetAsync($"api/v1/files?user_id={UserId}");
            if (!response.IsSuccessStatusCode)
                return StatusCode((int)response.StatusCode);

            var result = await response.Content.ReadFromJsonAsync<AgentFileListResponse>(_jsonOpts);
            return Json(result);
        }

        // POST /SpecbookRepository/Upload
        [HttpPost("Upload")]
        public async Task<IActionResult> Upload(IFormFile pdfFile, int budgetId)
        {
            if (pdfFile == null || pdfFile.ContentType != "application/pdf")
                return BadRequest("Se requiere un archivo PDF.");

            // Obtener catálogos para budget_context
            var uoms = await BudgetClient.ListUnitOfMeasureAsync();
            var currencies = await SearchClient.GetCurrencyListAsync();

            var budgetContext = new
            {
                budget_id = budgetId,
                default_currency = "USD",
                available_uom_codes = uoms.Select(u => u.Code).ToArray(),
                commodity_hints = new[] { "FF&E", "OS&E" },
            };

            using var form = new MultipartFormDataContent();
            form.Add(new StringContent(UserId), "user_id");
            form.Add(new StringContent(pdfFile.FileName), "original_name");
            form.Add(new StringContent(JsonSerializer.Serialize(budgetContext)), "budget_context");

            using var fileStream = pdfFile.OpenReadStream();
            var fileContent = new StreamContent(fileStream);
            fileContent.Headers.ContentType = new MediaTypeHeaderValue("application/pdf");
            form.Add(fileContent, "file", pdfFile.FileName);

            var response = await Agent.PostAsync("api/v1/files", form);

            if (!response.IsSuccessStatusCode)
            {
                _logger.LogError("Agent upload failed: {Status}", response.StatusCode);
                return StatusCode((int)response.StatusCode);
            }

            var result = await response.Content.ReadFromJsonAsync<AgentUploadResponse>(_jsonOpts);
            return Json(result);
        }

        // GET /SpecbookRepository/Status/{fileId}
        [HttpGet("Status/{fileId}")]
        public async Task<IActionResult> Status(string fileId)
        {
            var response = await Agent.GetAsync($"api/v1/files/{fileId}/status");
            if (!response.IsSuccessStatusCode)
                return StatusCode((int)response.StatusCode);

            var result = await response.Content
                .ReadFromJsonAsync<AgentFileStatusResponse>(_jsonOpts);
            return Json(result);
        }

        // GET /SpecbookRepository/Result/{fileId}?BudgetID={id}
        [HttpGet("Result/{fileId}")]
        public async Task<IActionResult> Result(string fileId, int budgetId)
        {
            var response = await Agent.GetAsync($"api/v1/files/{fileId}/result");

            if (response.StatusCode == System.Net.HttpStatusCode.Conflict)
            {
                var errBody = await response.Content.ReadAsStringAsync();
                return StatusCode(409, errBody);
            }

            if (!response.IsSuccessStatusCode)
                return StatusCode((int)response.StatusCode);

            var extraction = await response.Content
                .ReadFromJsonAsync<ExtractionResultResponse>(_jsonOpts);

            // Cargar catálogos del presupuesto
            var roomTypes  = await BudgetClient.RoomTypeListAsync(budgetId);
            var uoms       = await BudgetClient.ListUnitOfMeasureAsync();
            var currencies = await SearchClient.GetCurrencyListAsync();
            var commodities = await AdminClient.GetCommoditiesAsync();
            var groupingCodes = await BudgetClient.GroupingCodeListAsync(budgetId);

            var viewModel = new ReviewViewModel
            {
                FileId     = fileId,
                BudgetId   = budgetId,
                SourceFile = extraction!.SourceFile,
                Items      = extraction.Items.Select(i => new ReviewItemModel
                {
                    Description          = i.Description,
                    ReferenceNo          = i.ReferenceNo,
                    ReferenceNo2         = i.ReferenceNo2,
                    Quantity             = i.Quantity,
                    UomCode              = i.UomCode,
                    UnitPrice            = i.UnitPrice,
                    SpecPrice            = i.SpecPrice,
                    CurrencyCode         = i.CurrencyCode,
                    ControlNo            = i.ControlNo,
                    AlphaControlNo       = i.AlphaControlNo,
                    LineItemInstruction  = i.LineItemInstruction,
                    Freight              = i.Freight,
                    Taxable              = i.Taxable,
                    PurchaseFee          = i.PurchaseFee,
                    Allowance            = i.Allowance,
                    LeadTime             = i.LeadTime,
                    CommodityHint        = i.CommodityHint,
                    Confidence           = i.Confidence,
                    PageReferences       = i.PageReferences,
                    Notes                = i.Notes,
                }).ToList(),
                RoomTypes    = roomTypes.Select(r => new SelectListItem(r.Name, r.RoomID.ToString())),
                UnitOfMeasures = uoms.Select(u => new SelectListItem(u.Description, u.Code)),
                Currencies   = currencies.Select(c => new SelectListItem(c.Code, c.Code)),
                Commodities  = commodities.Select(c => new SelectListItem(c.Name, c.CommodityID.ToString())),
                GroupingCodes = groupingCodes.Select(g => new SelectListItem(g.Name, g.GroupingCodesID.ToString())),
            };

            // Si es AJAX, retornar JSON; si es navegación directa, renderizar vista
            if (Request.Headers["X-Requested-With"] == "XMLHttpRequest")
                return Json(viewModel);

            return View("Review", viewModel);
        }

        // DELETE /SpecbookRepository/Delete/{fileId}
        [HttpDelete("Delete/{fileId}")]
        public async Task<IActionResult> Delete(string fileId)
        {
            var request = new HttpRequestMessage(
                HttpMethod.Delete,
                $"api/v1/files/{fileId}");
            request.Headers.Add("X-User-Id", UserId);

            var response = await Agent.SendAsync(request);

            if (response.StatusCode == System.Net.HttpStatusCode.Forbidden)
                return Json(new { ok = false, error = "No autorizado" });

            return Json(new { ok = response.IsSuccessStatusCode });
        }

        // POST /SpecbookRepository/ImportItems
        [HttpPost("ImportItems")]
        public async Task<IActionResult> ImportItems([FromBody] ImportItemsRequest request)
        {
            var result = new ImportItemsResult { Total = request.Items.Count };

            for (int i = 0; i < request.Items.Count; i++)
            {
                var item = request.Items[i];
                try
                {
                    var budgetItem = MapToBudgetItem(item, request.BudgetId);
                    var saveResult = await BudgetController.SaveBudgetItemInternal(budgetItem);

                    if (saveResult.Saved)
                        result.Saved++;
                    else
                    {
                        result.Failed++;
                        result.Errors.Add(new ImportItemError
                        {
                            Index = i,
                            Description = item.Description,
                            Error = saveResult.ErrorMessage,
                        });
                    }
                }
                catch (Exception ex)
                {
                    result.Failed++;
                    result.Errors.Add(new ImportItemError
                    {
                        Index = i,
                        Description = item.Description,
                        Error = ex.Message,
                    });
                }
            }

            return Json(result);
        }

        private static BudgetItemModel MapToBudgetItem(ReviewItemModel item, int budgetId)
        {
            return new BudgetItemModel
            {
                BudgetID            = budgetId,
                BudgetItemID        = 0,
                RoomID              = item.RoomId,
                Description         = item.Description,
                Quantity            = item.Quantity,
                UOMCode             = item.UomCode,
                UnitPrice           = item.UnitPrice,
                SpecPrice           = item.SpecPrice,
                CurrencyCode        = item.CurrencyCode,
                ControlNo           = item.ControlNo,
                AlphaControlNo      = item.AlphaControlNo,
                ReferenceNo         = item.ReferenceNo,
                ReferenceNo2        = item.ReferenceNo2,
                LineItemInstruction = item.LineItemInstruction,
                LeadTime            = item.LeadTime,
                Freight             = item.Freight,
                Taxable             = item.Taxable,
                PurchaseFee         = item.PurchaseFee,
                Allowance           = item.Allowance,
                VendorID            = item.VendorId,
                ShipToAddressID     = item.ShipToAddressId,
                GroupingCodesID     = item.GroupingCodesId,
                CommodityID         = item.CommodityId,
                CommodityID2        = item.CommodityId2,
            };
        }
    }
}
```

---

## 5. Vista modal del repositorio

Crear `InternalMVCCore/Views/SpecbookRepository/_RepositoryModal.cshtml`.

```html
@model dynamic

<div id="specbookRepositoryWindow" style="display:none">
    <div class="sbr-repo-modal">

        <div class="sbr-repo-toolbar">
            <button id="btnNewUpload" class="k-button k-button-solid-primary"
                    onclick="sbrOpenUploadPanel()">
                Subir nuevo PDF
            </button>
            <div id="sbrUploadPanel" style="display:none; margin-top:10px">
                @(Html.Kendo().Upload()
                    .Name("sbrPdfUpload")
                    .Multiple(false)
                    .ShowFileList(false)
                    .Events(e => e
                        .Select("sbrOnFileSelected")
                    )
                )
            </div>
        </div>

        <div id="sbrGrid"></div>

    </div>
</div>

<script>
    var sbrBudgetId = null;  // Set from Specbook.cshtml before opening

    function sbrOpenUploadPanel() {
        $("#sbrUploadPanel").toggle();
    }

    function sbrOnFileSelected(e) {
        var file = e.files[0];
        if (!file) return;

        var formData = new FormData();
        formData.append("pdfFile", file.rawFile);
        formData.append("budgetId", sbrBudgetId);

        $.ajax({
            url: "/SpecbookRepository/Upload",
            method: "POST",
            data: formData,
            processData: false,
            contentType: false,
            success: function (res) {
                $("#sbrUploadPanel").hide();
                sbrRefreshGrid();
                sbrSubscribeToFile(res.file_id);
            },
            error: function () {
                alert("Error al subir el archivo. Intenta de nuevo.");
            }
        });
    }

    function sbrInitGrid() {
        $("#sbrGrid").kendoGrid({
            dataSource: {
                transport: {
                    read: {
                        url: "/SpecbookRepository/Files",
                        dataType: "json",
                    }
                },
                schema: {
                    data: "files",
                },
                serverPaging: false,
                serverSorting: false,
            },
            sortable: true,
            columns: [
                {
                    field: "original_name",
                    title: "Archivo",
                    width: 300,
                    template: "<span title='#=original_name#'>#=original_name#</span>",
                },
                {
                    field: "created_at",
                    title: "Fecha",
                    width: 120,
                    template: "#= kendo.toString(new Date(created_at), 'dd/MM/yyyy HH:mm') #",
                },
                {
                    field: "status",
                    title: "Estado",
                    width: 150,
                    template: sbrStatusTemplate,
                },
                {
                    field: "item_count",
                    title: "Items",
                    width: 70,
                    template: "#= item_count != null ? item_count : '—' #",
                },
                {
                    title: "Acciones",
                    width: 120,
                    template: sbrActionsTemplate,
                },
            ],
        });
    }

    function sbrStatusTemplate(item) {
        switch (item.status) {
            case "completed":
                return "<span class='sbr-badge sbr-badge-green'>✓ Listo</span>";
            case "processing":
                return "<span class='sbr-badge sbr-badge-blue'>" + item.progress + "%</span>" +
                       "<div class='k-progressbar' style='width:100px;display:inline-block'>" +
                       "  <span style='width:" + item.progress + "%'></span></div>";
            case "pending":
                return "<span class='sbr-badge sbr-badge-gray'>Pendiente</span>";
            case "failed":
                return "<span class='sbr-badge sbr-badge-red' title='" +
                       kendo.htmlEncode(item.error_message || '') + "'>✕ Error</span>";
            default:
                return item.status;
        }
    }

    function sbrActionsTemplate(item) {
        var actions = "";
        if (item.status === "completed") {
            actions += "<button class='k-button k-button-sm' " +
                       "onclick='sbrLoadResult(\"" + item.file_id + "\")'>Cargar</button> ";
        }
        actions += "<button class='k-button k-button-sm k-button-solid-error' " +
                   "onclick='sbrDeleteFile(\"" + item.file_id + "\")'>✕</button>";
        return actions;
    }

    function sbrLoadResult(fileId) {
        $("#specbookRepositoryWindow").data("kendoWindow").close();
        window.location.href = "/SpecbookRepository/Result/" + fileId + "?budgetId=" + sbrBudgetId;
    }

    function sbrDeleteFile(fileId) {
        if (!confirm("¿Eliminar este archivo?")) return;
        $.ajax({
            url: "/SpecbookRepository/Delete/" + fileId,
            method: "DELETE",
            success: function (res) {
                if (res.ok) sbrRefreshGrid();
                else alert("No se pudo eliminar: " + res.error);
            }
        });
    }

    function sbrRefreshGrid() {
        var grid = $("#sbrGrid").data("kendoGrid");
        if (grid) grid.dataSource.read();
    }

    // --- WebSocket (Socket.io) ---
    var sbrSocket = null;

    function sbrConnectWebSocket() {
        if (sbrSocket) return;
        sbrSocket = io("/api/v1/ws", {
            query: { token: window.__agentApiKey || "", user_id: window.__userId || "" },
            transports: ["websocket"],
        });
        sbrSocket.on("message", function (msg) {
            sbrHandleWsMessage(msg);
        });
        sbrSocket.on("disconnect", function () {
            sbrSocket = null;
        });
    }

    function sbrSubscribeToFile(fileId) {
        sbrConnectWebSocket();
        sbrSocket.emit("subscribe", { file_id: fileId });
    }

    function sbrHandleWsMessage(msg) {
        if (msg.type === "progress" || msg.type === "completed" || msg.type === "error") {
            sbrRefreshGrid();
        }
    }

    // Init on load
    $(function () {
        sbrInitGrid();
        sbrConnectWebSocket();
    });
</script>
```

> **Nota WebSocket**: El agente usa Socket.io. Incluir el cliente en el layout (`_Layout.cshtml`):
> ```html
> <script src="https://cdn.socket.io/4.8.0/socket.io.min.js"></script>
> ```
> Exponer `window.__agentApiKey` y `window.__userId` desde el layout o desde el controlador vía `ViewBag`.

---

## 6. Vista de revisión

Crear `InternalMVCCore/Views/SpecbookRepository/Review.cshtml`.

```html
@model InternalMVCCore.Models.SpecbookRepository.ReviewViewModel

@{
    ViewBag.Title = "Revisión de extracción";
    Layout = "~/Views/Shared/_Layout.cshtml";
}

<div class="sbr-review-header">
    <h3>Revisión: @Model.SourceFile &rarr; Presupuesto #@Model.BudgetId</h3>
    <p>@Model.Items.Count items extraídos</p>
</div>

<div id="sbrReviewGrid"></div>

<div class="sbr-review-footer">
    <span id="sbrPendingMsg" class="text-warning" style="display:none">
        * Algunos items no tienen RoomID asignado. Completa antes de importar.
    </span>
    <button id="btnImportAll" class="k-button k-button-solid-primary" onclick="sbrImportAll()">
        Importar todos
    </button>
    <button class="k-button" onclick="history.back()">Cancelar</button>
</div>

<div id="sbrImportProgress" style="display:none">
    <p>Importando... <span id="sbrImportCount">0</span> / @Model.Items.Count</p>
</div>

@section Scripts {
<script>
    var sbrItems = @Html.Raw(Json.Serialize(Model.Items));
    var sbrBudgetId = @Model.BudgetId;
    var sbrFileId = "@Model.FileId";
    var sbrRoomTypes    = @Html.Raw(Json.Serialize(Model.RoomTypes.Select(x => new { text = x.Text, value = x.Value })));
    var sbrUoms         = @Html.Raw(Json.Serialize(Model.UnitOfMeasures.Select(x => new { text = x.Text, value = x.Value })));
    var sbrCurrencies   = @Html.Raw(Json.Serialize(Model.Currencies.Select(x => new { text = x.Text, value = x.Value })));
    var sbrCommodities  = @Html.Raw(Json.Serialize(Model.Commodities.Select(x => new { text = x.Text, value = x.Value })));

    $(function () {
        $("#sbrReviewGrid").kendoGrid({
            dataSource: {
                data: sbrItems,
                schema: {
                    model: {
                        fields: {
                            description:        { type: "string" },
                            quantity:           { type: "number" },
                            uom_code:           { type: "string" },
                            unit_price:         { type: "number" },
                            control_no:         { type: "string" },
                            currency_code:      { type: "string" },
                            room_id:            { type: "number", defaultValue: 0 },
                            commodity_id:       { type: "number" },
                            confidence:         { type: "number" },
                        }
                    }
                }
            },
            editable: true,
            sortable: true,
            rowTemplate: kendo.template($("#sbrRowTemplate").html()),
            columns: [
                { field: "description",    title: "Descripción",   width: 250 },
                { field: "control_no",     title: "Control",        width: 80  },
                { field: "uom_code",       title: "UOM",            width: 70  },
                { field: "quantity",       title: "Cant.",          width: 70,  format: "{0:n2}" },
                { field: "unit_price",     title: "P.U.",           width: 90,  format: "{0:c2}" },
                { field: "currency_code",  title: "Moneda",         width: 80  },
                {
                    title: "Room (*)",
                    width: 180,
                    template: function(item) {
                        return "<select class='sbr-room-select' data-uid='" + item.uid + "' " +
                               "onchange='sbrOnRoomChange(this)'>" +
                               "<option value=''>— Seleccionar —</option>" +
                               sbrRoomTypes.map(function(r) {
                                   return "<option value='" + r.value + "' " +
                                          (item.roomId == r.value ? "selected" : "") + ">" +
                                          kendo.htmlEncode(r.text) + "</option>";
                               }).join("") +
                               "</select>";
                    }
                },
                {
                    title: "Commodity",
                    width: 150,
                    template: function(item) {
                        return "<select class='sbr-commodity-select' data-uid='" + item.uid + "' " +
                               "onchange='sbrOnCommodityChange(this)'>" +
                               "<option value=''>— Opcional —</option>" +
                               sbrCommodities.map(function(c) {
                                   return "<option value='" + c.value + "'>" +
                                          kendo.htmlEncode(c.text) + "</option>";
                               }).join("") +
                               "</select>";
                    }
                },
            ],
            dataBound: sbrApplyRowColors,
        });
    });

    function sbrOnRoomChange(select) {
        var uid = $(select).data("uid");
        var grid = $("#sbrReviewGrid").data("kendoGrid");
        var item = grid.dataSource.getByUid(uid);
        item.set("roomId", parseInt(select.value) || 0);
        sbrValidateReady();
    }

    function sbrOnCommodityChange(select) {
        var uid = $(select).data("uid");
        var grid = $("#sbrReviewGrid").data("kendoGrid");
        var item = grid.dataSource.getByUid(uid);
        item.set("commodityId", parseInt(select.value) || null);
    }

    function sbrApplyRowColors() {
        var grid = $("#sbrReviewGrid").data("kendoGrid");
        grid.dataSource.data().forEach(function (item) {
            var row = grid.tbody.find("[data-uid='" + item.uid + "']");
            if (item.roomId <= 0)
                row.addClass("sbr-row-missing");
            else
                row.removeClass("sbr-row-missing");

            if (item.confidence < 0.7)
                row.addClass("sbr-row-review");
        });
        sbrValidateReady();
    }

    function sbrValidateReady() {
        var grid = $("#sbrReviewGrid").data("kendoGrid");
        var allReady = grid.dataSource.data().every(function (i) { return i.roomId > 0; });
        $("#btnImportAll").prop("disabled", !allReady);
        $("#sbrPendingMsg").toggle(!allReady);
    }

    function sbrImportAll() {
        var grid = $("#sbrReviewGrid").data("kendoGrid");
        var items = grid.dataSource.data().toJSON();

        $("#sbrImportProgress").show();
        $("#btnImportAll").prop("disabled", true);

        $.ajax({
            url: "/SpecbookRepository/ImportItems",
            method: "POST",
            contentType: "application/json",
            data: JSON.stringify({ budget_id: sbrBudgetId, items: items }),
            success: function (result) {
                $("#sbrImportProgress").hide();
                if (result.failed === 0) {
                    alert("✓ " + result.saved + " items importados correctamente.");
                    window.location.href = "/Budget/Specbook?BudgetID=" + sbrBudgetId +
                                           "&imported=" + result.saved;
                } else {
                    var errMsg = result.errors.map(function (e) {
                        return "Item " + (e.index + 1) + " (" + e.description + "): " + e.error;
                    }).join("\n");
                    alert("Importados: " + result.saved + "\nFallidos: " + result.failed +
                          "\n\nErrores:\n" + errMsg);
                }
            },
            error: function () {
                $("#sbrImportProgress").hide();
                alert("Error al importar. Intenta de nuevo.");
                $("#btnImportAll").prop("disabled", false);
            }
        });
    }
</script>

<style>
    .sbr-row-missing  td { background-color: #fff3cd !important; }
    .sbr-row-review   td { background-color: #ffe0b2 !important; }
    .sbr-review-footer { margin-top: 12px; display: flex; align-items: center; gap: 8px; }
    .sbr-review-header { margin-bottom: 12px; }
</style>
}
```

---

## 7. Modificación de Specbook.cshtml

En `InternalMVCCore/Views/Budget/Specbook.cshtml`, agregar inmediatamente después del botón existente de carga PDF:

```html
@* Agregar junto al botón existente de carga PDF *@
<button id="btnAiRepository"
        type="button"
        class="k-button k-button-solid-primary"
        onclick="openSpecbookRepository()">
    AI
</button>

@* Kendo Window para el repositorio *@
@(Html.Kendo().Window()
    .Name("specbookRepositoryWindow")
    .Title("Repositorio de Specbooks")
    .Width(900)
    .Height(600)
    .Visible(false)
    .Resizable()
    .Modal(true)
    .Content(@<text>
        @Html.Partial("~/Views/SpecbookRepository/_RepositoryModal.cshtml")
    </text>)
)

@section Scripts {
<script>
    function openSpecbookRepository() {
        sbrBudgetId = @ViewBag.BudgetID;   // pasar BudgetID al modal
        $("#specbookRepositoryWindow").data("kendoWindow").open().center();
        sbrRefreshGrid();                  // refrescar lista al abrir
    }
</script>
}
```

---

## 8. JavaScript — WebSocket y lógica UI

### 8.1 Incluir Socket.io en `_Layout.cshtml`

```html
@* En la sección de scripts, antes del bundle de la app *@
<script src="https://cdn.socket.io/4.8.0/socket.io.min.js"
        integrity="sha384-..."
        crossorigin="anonymous"></script>
```

### 8.2 Exponer `userId` y `apiKey` al frontend

En `_Layout.cshtml`, dentro de `<head>` o al inicio del body:

```html
@if (User.Identity?.IsAuthenticated == true)
{
    <script>
        window.__userId = "@SystemUser.UserID";
        window.__agentApiKey = "@Configuration["AgentSettings:ApiKey"]";
        window.__agentBaseUrl = "@Configuration["AgentSettings:BaseUrl"]";
    </script>
}
```

> **Alternativa segura**: si no quieres exponer el `ApiKey` al browser (recomendado en producción), el WebSocket se conecta **sin autenticación** al ser una conexión originada desde el servidor. En ese caso, configura `AGENT_API_KEY=""` en el agente (auth deshabilitada) y usa firewall/VPN para restringir acceso.

### 8.3 Polling fallback (si WebSocket no disponible)

En `_RepositoryModal.cshtml`, dentro del bloque `<script>`:

```javascript
// Fallback: polling cada 5s para archivos en processing
var sbrPollingTimers = {};

function sbrStartPolling(fileId) {
    if (sbrPollingTimers[fileId]) return;
    sbrPollingTimers[fileId] = setInterval(function () {
        $.getJSON("/SpecbookRepository/Status/" + fileId, function (status) {
            if (status.status === "completed" || status.status === "failed") {
                clearInterval(sbrPollingTimers[fileId]);
                delete sbrPollingTimers[fileId];
            }
            sbrRefreshGrid();
        });
    }, 5000);
}

// Usar polling si WebSocket no está disponible
function sbrConnectWebSocketOrFallback(fileId) {
    if (typeof io !== "undefined") {
        sbrConnectWebSocket();
        sbrSubscribeToFile(fileId);
    } else {
        sbrStartPolling(fileId);
    }
}
```

---

## 9. Variables de entorno y configuración

### 9.1 `appsettings.Development.json`

```json
{
  "AgentSettings": {
    "BaseUrl": "http://localhost:4101",
    "ApiKey": ""
  }
}
```

### 9.2 `appsettings.Production.json`

```json
{
  "AgentSettings": {
    "BaseUrl": "https://agent.internal.parker.com",
    "ApiKey": "REEMPLAZAR_CON_CLAVE_SEGURA"
  }
}
```

### 9.3 Variables de entorno del agente (`.env`)

```
REDIS_HOST=localhost
REDIS_PORT=6379
PORT=4101
UPLOADS_PATH=uploads
OUT_PATH=out
AGENT_API_KEY=REEMPLAZAR_CON_CLAVE_SEGURA
```

### 9.4 Verificación del contrato

Antes de integrar, verificar que el agente responde correctamente:

```bash
# Health check
curl http://localhost:4101/api/v1/files?user_id=test

# Subir PDF de prueba
curl -X POST http://localhost:4101/api/v1/files \
  -H "Authorization: Bearer <api_key>" \
  -F "user_id=1234" \
  -F "original_name=test.pdf" \
  -F "file=@/path/to/test.pdf"

# Ver estado
curl http://localhost:4101/api/v1/files/<file_id>/status \
  -H "Authorization: Bearer <api_key>"

# Ver resultado
curl http://localhost:4101/api/v1/files/<file_id>/result \
  -H "Authorization: Bearer <api_key>"
```

---

## Checklist de implementación

- [ ] Agregar `AgentSettings` a `appsettings.json`
- [ ] Registrar `HttpClient("SpecbookAgent")` en `Program.cs`
- [ ] Crear modelos en `Models/SpecbookRepository/`
- [ ] Crear `SpecbookRepositoryController.cs`
- [ ] Crear `Views/SpecbookRepository/_RepositoryModal.cshtml`
- [ ] Crear `Views/SpecbookRepository/Review.cshtml`
- [ ] Modificar `Views/Budget/Specbook.cshtml` (botón AI + Kendo Window)
- [ ] Incluir Socket.io en `_Layout.cshtml`
- [ ] Exponer `window.__userId` y `window.__agentApiKey` en `_Layout.cshtml`
- [ ] Probar flujo completo con PDF real
- [ ] Validar que `BudgetItemModel` recibe campos correctamente en `SaveBudgetItem`
