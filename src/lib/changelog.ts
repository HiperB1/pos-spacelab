export interface VersionNota {
  version: string;
  fecha: string;
  novedades?: string[];
  mejoras?: string[];
  correcciones?: string[];
}

export const changelog: VersionNota[] = [
  {
    version: "1.0.7",
    fecha: "2026-12-01",
    novedades: [
      "Abono manual con concepto en Pedidos > Saldos: se registra un pago parcial del domiciliario y se descuenta del saldo pendiente",
      "Abono marcando facturas: las facturas seleccionadas quedan como pagadas solo al confirmar con \"Guardar\"",
      "Botón \"Limpiar no despachados\" en Pendientes para sacar de la lista los pedidos que no salieron, sin anular facturas ni mover inventario",
      "En contra entrega, si el descuento es igual al envío cotizado, se sugiere usar \"Anticipo de envío\" con un botón \"Usar anticipo\" (el descuento cambia el valor declarado y el costo del envío)",
      "Si el total que cobrará Venndelo no coincide con la factura, aparece un aviso que no se cierra solo, con botón para cancelar el pedido; la factura se ajusta a los valores de Venndelo para cuadrar con lo que se cobra en la puerta",
    ],
    mejoras: [
      "Las facturas locales aceptan productos en $0 (regalos); en pedidos nacionales sigue sin permitirse porque Venndelo no los acepta",
      "Al emitir una factura nacional se ve el resumen \"Pedido creado en Venndelo\", y se avisa si no se pudo crear el envío o la guía",
      "Antes de reintentar \"Crear pedido\" se pide revisar en Venndelo que el pedido no exista, para no duplicarlo",
      "El peso de los combos se calcula con la suma de sus productos, y la cotización y el pedido usan los mismos valores por defecto de Configuración",
    ],
    correcciones: [
      "Un pedido nacional con descuento del 100 % (o mayor al valor de los productos) ya no se puede emitir: Venndelo cobraba el precio completo en la puerta. Si el cliente pagó todo, usa \"Ya Pagado\"",
      "Ya no se aceptan descuentos negativos, precios negativos ni cantidades con decimales",
      "Anular una factura con pedido ya despachado ya no la marca como cancelada en Venndelo: primero se cancela allá y, si Venndelo no lo confirma, se pide confirmación para anular solo en el POS",
      "El pedido de Venndelo queda vinculado a la factura apenas se crea, así que cerrar la app mientras se genera la guía ya no provoca pedidos duplicados",
      "Doble clic en \"Emitir Factura\" ya no crea dos facturas ni dos pedidos",
      "Cambiar productos o cantidades después de cotizar obliga a cotizar el envío de nuevo",
      "Al cambiar el producto de una fila ya no se heredan el peso y las medidas del anterior",
      "\"Ingresos (Mes)\" en Inicio ya no suma todo el histórico: muestra solo las ventas del mes actual",
      "\"Venta Hoy\" usa la fecha local y ya no se desfasa por la hora UTC",
      "El gráfico de ventas mensuales ya no mezcla años distintos ni corre al mes anterior las facturas del día 1",
    ],
  },
  {
    version: "1.0.6",
    fecha: "2026-09-22",
    novedades: [
      "Anticipo de envío en pedidos contra entrega: lo que el cliente pagó por adelantado se descuenta del cobro en la puerta sin bajar el precio del producto",
      "Botón \"Crear pedido\" para reintentar en Venndelo las facturas nacionales que quedaron sin pedido",
      "La factura en PDF muestra el anticipo y el saldo a cobrar contra entrega; la exportación a Excel incluye el anticipo",
    ],
    mejoras: [
      "La ciudad origen se valida contra las ciudades de Venndelo al guardar la configuración",
      "Mensajes de error más claros cuando Venndelo rechaza un pedido (ciudad suspendida, ciudad no encontrada, producto sin variante)",
    ],
    correcciones: [
      "El código DANE de la ciudad origen ya no genera ceros extra: se envía en el formato de 8 dígitos que exige Venndelo",
      "Ya no se usa Bogotá como origen cuando la ciudad origen está vacía",
      "La cotización de envío ya no falla con \"Se requiere variation_id\" para productos sincronizados",
      "Si falla la cotización automática, la factura no se crea con envío en $0",
      "Las facturas ya no se vinculan por error al pedido Venndelo de otra factura",
    ],
  },
  {
    version: "1.0.5",
    fecha: "2026-06-17",
    correcciones: [
      "Los pedidos nacionales con descuento ahora cuadran correctamente el COD, el flete y el total",
      "El respaldo de datos guarda el store completo, evitando la pérdida silenciosa de colecciones al exportar/importar",
    ],
  },
  {
    version: "1.0.4",
    fecha: "2026-05-26",
    mejoras: [
      "El QR configurable de la guía de envío local es más grande y está mejor posicionado verticalmente",
    ],
  },
  {
    version: "1.0.3",
    fecha: "2026-05-26",
    correcciones: [
      "La guía de envío local ahora se genera en una sola página: el ícono de SpaceLab aparece correctamente debajo del texto de agradecimiento",
    ],
  },
  {
    version: "1.0.2",
    fecha: "2026-05-26",
    novedades: [
      "Ícono decorativo (nave espacial) en la sección de agradecimientos de la guía de envío local",
      "QR de la guía de envío local configurable desde Configuración: subir, previsualizar y eliminar la imagen",
      "Campo de barrio de Medellín en pedidos locales",
    ],
    mejoras: [
      "Nuevo ícono de la aplicación",
      "Funciones de generación de PDF convertidas a useCallback para evitar re-renders innecesarios",
    ],
    correcciones: [
      "Timeout corregido en la generación de la guía de envío local",
      "Cancelación automática del pedido en Venndelo al anular una factura nacional",
      "Regeneración de guía Venndelo corregida después de anulación",
      "Recuadro negro eliminado de la sección de agradecimientos en la guía local",
    ],
  },
  {
    version: "1.0.1",
    fecha: "2026-05-22",
    mejoras: [
      "PDFs de factura, cotización y guía de envío adaptados al tamaño exacto del papel POS: 100 × 95 mm",
      "Escala global proporcional en facturas y cotizaciones: todo el contenido se comprime automáticamente para caber en una sola página, sin importar la cantidad de ítems",
      "Tipografía más grande y legible en todos los PDFs (fuentes en negrita, color negro puro)",
      "Logo de la empresa se escala proporcionalmente con 'fit' en lugar de ancho fijo, evitando deformaciones",
      "Guía de envío local rediseñada con estética espacial y marco negro en el borde del PDF",
      "Columnas de precio y cantidad en la tabla de ítems ajustadas para aprovechar mejor el espacio",
    ],
    correcciones: [
      "PDFs ya no generan página en blanco al final cuando el contenido es pequeño",
      "Algoritmo de escala reemplazado: ahora usa escala global proporcional en lugar de reducir solo la tipografía de la tabla, logrando resultados visualmente consistentes",
      "Márgenes y espaciados internos del PDF ahora se escalan junto con las fuentes, eliminando cortes de contenido",
    ],
  },
  {
    version: "1.0.0",
    fecha: "2026-05-21",
    novedades: [
      "Sistema completo de facturación con generación de PDF",
      "Gestión de inventario multinivel: materias primas, subproductos y productos terminados",
      "Sistema de combos con descuento automático de inventario al facturar",
      "Módulo de cotizaciones con conversión directa a factura",
      "Módulo de notas de crédito vinculadas a facturas",
      "Módulo de pedidos con asignación a domiciliarios",
      "Sistema de abonos y saldos pendientes para domiciliarios con comprobantes de imagen",
      "Integración Venndelo: cotización de envío en tiempo real con dimensiones reales por producto",
      "Integración Venndelo: creación de órdenes y guías de envío desde facturas",
      "Guía de envío generada como sticker PDF 95×95 mm",
      "Sincronización bidireccional de peso y dimensiones de productos con Venndelo",
      "Auto-actualización de la aplicación desde GitHub con firma digital",
      "Exportación a Excel con desglose completo factura por factura",
      "Módulo de reportes multihojas (facturas, productos, clientes)",
      "Búsqueda global en toda la aplicación",
      "Dashboard con KPIs: ventas del día, facturas pendientes, top productos y top días",
      "Historial de movimientos de inventario con trazabilidad completa",
      "Sistema de notas de actualización: modal automático al recibir nueva versión",
      "Botón para formatear datos transaccionales en Configuración",
    ],
    mejoras: [
      "Generación de PDFs y reportes Excel funciona correctamente en macOS",
      "Los archivos se guardan en Documentos/MySpace/PDFs y Documentos/MySpace/Reportes",
      "El PDF o Excel se abre automáticamente tras generarse",
      "Hoja 'Facturas' aparece como primera pestaña en el reporte Excel",
      "Dashboard: Top Productos muestra lista ordenada en lugar de gráfico de barras",
      "Cotización de envío usa las dimensiones reales registradas por producto",
      "Cotización de envío visible en tiempo real antes de emitir la factura",
      "Codificación base64 nativa: generación de archivos prácticamente instantánea",
    ],
    correcciones: [
      "Generación de archivos corregida en macOS (WKWebView / apertura automática)",
      "Saldos pendientes de domiciliarios calculados con abonos registrados, no con checks de facturas",
      "Cotización de envío usa el método de pago real y el precio real del producto",
      "Sincronización de precios desde la API Venndelo corregida",
      "Identificación del cliente omitida en Venndelo si está vacía",
      "Typo Manuel → Manual en formulario de facturas",
    ],
  },
  {
    version: "0.1.30",
    fecha: "2026-05-16",
    correcciones: [
      "Generación de PDFs y reportes Excel ahora funciona correctamente en macOS",
      "Los archivos ya no se guardan como 'Unknown' sin extensión en macOS",
      "El permiso de apertura de archivos locales (opener) estaba bloqueando la previsualización",
    ],
    mejoras: [
      "Los archivos se guardan en Documentos/MySpace/PDFs y Documentos/MySpace/Reportes",
      "El PDF o Excel se abre automáticamente tras generarse",
      "Codificación base64 nativa: generación de archivos es ahora prácticamente instantánea",
    ],
  },
  {
    version: "0.1.29",
    fecha: "2026-05-16",
    novedades: [
      "Sistema de notas de actualización: modal automático al recibir una nueva versión",
      "Acceso al historial de versiones desde Configuración → Ver novedades",
    ],
  },
  {
    version: "0.1.28",
    fecha: "2026-05-16",
    novedades: [
      "Cotización de envío visible en tiempo real antes de emitir factura",
      "Sistema de notas de actualización: ahora puedes ver qué cambió en cada versión",
    ],
    mejoras: [
      "Cálculo de envío usa el total cotizado real (quoted_shipping_total)",
      "Validación de productos antes de cotizar envío",
    ],
    correcciones: [
      "Cotización de envío ahora usa el método de pago y precio real del producto",
      "Limpieza del payload de cotización para evitar errores de la API",
    ],
  },
];
