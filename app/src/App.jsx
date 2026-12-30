import React, {
  useState,
  useEffect,
  useCallback,
  useMemo,
  useRef,
  Fragment,
} from "react";
import jsQR from "jsqr";
import logoISE from "./assets/Logo_ISE.png";       // tu logo (IndustriaMe / ISE)
import logoCliente from "./assets/innova.png";     // logo del cliente (Innova Schools)
import { jsPDF } from "jspdf";
import html2canvas from "html2canvas";
import ActivarPush from "./ActivarPush.jsx";
import { hasAppData, loadAppState, saveAppState, saveAppStateV2, uploadFile, getStockMovimientos } from "./api/db.js";
import {
  QrCode, Wrench, ClipboardList, BarChart3, Plus, X, ChevronRight, ChevronDown,
  ChevronLeft, ChevronUp, AlertTriangle, CheckCircle2, Clock, DollarSign, Building2, Layers,
  Users, ShieldCheck, ArrowLeft, Download, Send, Trash2, Pencil, CalendarDays,
  Filter, KeyRound, Eye, EyeOff, Camera, LogOut, TrendingUp, Wallet, Star, Info, RefreshCw, FileText, Search, Bell, ShoppingCart, Columns3, Paperclip
} from "lucide-react";
import {
  BarChart, Bar, LineChart, Line, ReferenceLine, XAxis, YAxis, CartesianGrid,
  Tooltip, ResponsiveContainer, Legend
} from "recharts";

/* ============================================================================
   1. CONFIGURACIÓN Y CONSTANTES
   ========================================================================= */

const PRESUPUESTO_MENSUAL_SEDE = 100;   // USD/mes por sede — solo materiales
const FEE_SERVICIO_SEDE = 450;          // USD/mes — nuestro honorario por sede
// MTBF: más alto es mejor. MTTR: más bajo es mejor.
const colorMTBF = (v) => (v === null ? COLORS.slate : v >= 7 ? COLORS.verde : v >= 3 ? COLORS.ambar : COLORS.rojo);
const colorCumpl = (p) => (p === null ? COLORS.slate : p >= 80 ? COLORS.verde : p >= 50 ? COLORS.ambar : COLORS.rojo);

/* Tiempo de respuesta comprometido por criticidad (días). Una novedad crítica
   y una baja no se miden con la misma vara: sin esto, el indicador global
   queda arrastrado por las de baja criticidad, que legítimamente esperan
   materiales o planificación. */
const META_MTTR = { critico: 1, alta: 2, media: 5, baja: 10 };
const META_MTTR_GLOBAL = 3;
// El MTTA usa las mismas metas que el MTTR (días)
// Verde dentro de meta · ámbar hasta 1.5x · rojo por encima
const colorVsMeta = (v, meta) =>
  v === null || v === undefined ? COLORS.slate : v <= meta ? COLORS.verde : v <= meta * 1.5 ? COLORS.ambar : COLORS.rojo;

const COLORS = {
  charcoal: "#35383C",
  charcoalLight: "#4A4E54",
  orange: "#ED5B23",
  cream: "#F5F3EE",
  paper: "#FBFAF7",
  slate: "#787D85",
  line: "#E3E0D8",
  rojo: "#C1442D",
  ambar: "#D9A441",
  verde: "#2E7D5B",
  vino: "#7A1F1F",
};

// --- Roles: el tipo de usuario Y el permiso son lo mismo ---
const ROLES = {
  solicitante: { label: "Solicitante", desc: "Reporta novedades de su sede", color: COLORS.orange, sedes: "una" },
  tecnico: { label: "Técnico de Mantenimiento", desc: "Ejecuta actividades en sus sedes", color: COLORS.charcoal, sedes: "varias" },
  admin: { label: "Supervisor Administrador", desc: "Control total del sistema", color: COLORS.verde, sedes: "todas" },
  // Retirado: se conserva solo para reconocer usuarios antiguos; no se ofrece al crear usuarios
  cliente: { label: "Cliente (retirado)", desc: "Perfil retirado", color: "#3B6EA5", sedes: "todas", retirado: true },
};
const ROL_IDS = Object.keys(ROLES).filter((r) => !ROLES[r].retirado);
const rolDe = (u) => ROLES[u?.rol] || ROLES.solicitante;

// --- Estados de actividad (comunes a preventivo y correctivo) ---
const cSlate = { color: COLORS.slate };
const cChar = { color: COLORS.charcoal };
const cOrange = { color: COLORS.orange };
const bLine = { borderColor: COLORS.line };
const cardStyle = { borderColor: COLORS.line, background: "white" };

const ESTADOS = {
  pendiente: { label: "Sin Programar", color: COLORS.slate },
  por_aprobar: { label: "En aprobación", color: "#7B5EA7" },
  aprobada: { label: "Aprobada", color: "#3B6EA5" },
  rechazada: { label: "Rechazada", color: COLORS.rojo },
  programada: { label: "Programada", color: COLORS.ambar },
  en_proceso: { label: "En proceso", color: COLORS.orange },
  espera: { label: "En espera", color: "#3B6EA5" },
  completada: { label: "Completada", color: COLORS.verde },
  // Servicio recién pasado desde una solicitud: el supervisor completa tipo
  // de proveedor y presupuesto antes de enviarlo a aprobación del cliente
  por_definir: { label: "Por definir", color: "#8D6FB8" },
  // Líneas de servicio dentro de una orden
  por_valorar: { label: "Por valorar", color: COLORS.ambar },
  por_proformar: { label: "Valorado", color: COLORS.orange },
  en_proforma: { label: "En proforma", color: "#7B5EA7" },
  ejecutado: { label: "Ejecutado", color: COLORS.verde },
};
const ESTADOS_EJECUCION = ["programada", "en_proceso", "espera", "completada"];
// Estados en los que la actividad sigue viva (ya activada, aún sin cerrar)
const ESTADOS_ABIERTOS = ["programada", "en_proceso", "espera"];

/* Motivos frecuentes de reprogramación. El primero es el caso típico:
   se detecta en campo que falta un repuesto y hay que comprarlo. */

const MOTIVOS_REPROG = [
  "Se adelanta por reprogramación",
  "Falta de repuesto o material",
  "Requiere compra o cotización",
  "Sin acceso al área",
  "Falta de personal o herramienta",
  "Condiciones climáticas",
  "Priorizada otra emergencia",
  "Solicitud del cliente",
  "Otro",
];

// --- Criticidad (solo correctivos) ---
const CRITICIDAD = {
  critico: { label: "Crítico", color: COLORS.vino, nivel: 4 },
  alta: { label: "Alta", color: COLORS.rojo, nivel: 3 },
  media: { label: "Media", color: COLORS.ambar, nivel: 2 },
  baja: { label: "Baja", color: COLORS.verde, nivel: 1 },
};
const CRITICIDAD_IDS = ["critico", "alta", "media", "baja"];

/* --- Materiales comprados: flujo retirado ---
   Ya no se crean ni se aprueban materiales nuevos; estas etiquetas quedan solo
   para mostrar, como consulta, los registros que se hicieron con ese flujo. */
const MAT_ESTADO = {
  borrador: { label: "En elaboración", color: COLORS.slate },
  pendiente_costeo: { label: "En presupuesto", color: COLORS.ambar },
  pendiente_aprobacion: { label: "Pendiente de aprobación", color: COLORS.orange },
  en_espera: { label: "En espera", color: "#3B6EA5" },
  aprobado: { label: "Aprobado", color: COLORS.verde },
  rechazado: { label: "Rechazado", color: COLORS.rojo },
};

const FRECUENCIAS = ["Mensual", "Trimestral", "Semestral", "Anual"];
const FRECUENCIA_DIAS = { Mensual: 30, Trimestral: 90, Semestral: 180, Anual: 365 };
/* Para el plan anual se avanza por meses, no por días: así las ocurrencias
   caen siempre en el mismo día del mes y el cronograma queda alineado al
   calendario, que es como el cliente lo lee. */
const FRECUENCIA_MESES = { Mensual: 1, Trimestral: 3, Semestral: 6, Anual: 12 };
const DURACION_UNIDADES = [["minutos", "min"], ["horas", "horas"], ["dias", "días"]];

/* --- Pasos del procedimiento ------------------------------------------------
   Un procedimiento ya no es un bloque de texto: es una lista de pasos, cada
   uno con un tipo que define cómo lo llena el técnico en campo.
--------------------------------------------------------------------------- */
const TIPOS_PASO = {
  texto:      { label: "Texto",      desc: "Instrucción o encabezado, sin dato que llenar", icon: "¶" },
  check:      { label: "Check list", desc: "Casilla que el técnico marca al ejecutar",      icon: "☐" },
  validacion: { label: "Validación", desc: "Respuesta Sí / No",                             icon: "?" },
  estado:     { label: "Estado",     desc: "Bueno / Alarma / Malo",                         icon: "◐" },
  numero:     { label: "Número",     desc: "Valor numérico con su unidad",                  icon: "#" },
};
const TIPOS_PASO_IDS = ["texto", "check", "validacion", "estado", "numero"];

const ESTADO_PASO = {
  bueno:  { label: "Bueno",  color: COLORS.verde },
  alarma: { label: "Alarma", color: COLORS.ambar },
  malo:   { label: "Malo",   color: COLORS.rojo },
};
const ESTADO_PASO_IDS = ["bueno", "alarma", "malo"];

const VALIDACION = { si: { label: "Sí", color: COLORS.verde }, no: { label: "No", color: COLORS.rojo } };

/* Valor inicial vacío según el tipo de paso */
const valorVacio = (tipo) => (tipo === "check" ? false : "");

/* Convierte un procedimiento antiguo (texto plano) en pasos de tipo texto,
   para que los planes ya creados no pierdan su contenido. */
function pasosDesdeTexto(txt) {
  if (!txt || !txt.trim()) return [];
  return txt.split("\n").map((l) => l.trim()).filter(Boolean)
    .map((linea) => ({ id: uid("paso"), tipo: "texto", texto: linea, unidad: "" }));
}

/* Snapshot de los pasos del plan hacia la orden: la OT guarda su propia copia
   con los valores que va llenando el técnico, de modo que si el plan cambia
   después, el historial de lo ejecutado no se altera. */
const checklistDesdePasos = (pasos) =>
  (pasos || []).map((p) => ({ ...p, valor: valorVacio(p.tipo) }));

/* Cuántos pasos exigen dato y cuántos ya se llenaron */
function avanceChecklist(items) {
  const requieren = (items || []).filter((i) => i.tipo !== "texto");
  const hechos = requieren.filter((i) =>
    i.tipo === "check" ? i.valor === true : i.valor !== "" && i.valor !== null && i.valor !== undefined
  );
  const alertas = requieren.filter((i) =>
    (i.tipo === "estado" && (i.valor === "malo" || i.valor === "alarma")) ||
    (i.tipo === "validacion" && i.valor === "no")
  );
  return {
    total: requieren.length,
    hechos: hechos.length,
    pendientes: requieren.length - hechos.length,
    alertas,
    pct: requieren.length ? (hechos.length / requieren.length) * 100 : null,
  };
}

const SEMAFORO = {
  0: { label: "Sin historial", color: COLORS.slate, nivel: 0 },
  1: { label: "Al día", color: COLORS.verde, nivel: 1 },
  2: { label: "Por vencer", color: COLORS.ambar, nivel: 2 },
  3: { label: "Vencido", color: COLORS.rojo, nivel: 3 },
  4: { label: "Muy vencido", color: COLORS.vino, nivel: 4 },
};

const CATEGORIAS_BASE = [
  "HERRAJERIA", "CARPINTERIA", "CANALETAS", "PUERTAS PRINCIPALES DE INGRESO VEHICULAR",
  "EQUIPOS MENORES", "CERCA ELECTRICA", "SEGURIDAD FISICA", "SISTEMA CONTRA INCENDIOS",
  "ALARMAS", "SISTEMA HIDRAULICOS Y SANITARIOS", "BEBEDEROS", "CESPED SINTÉTICO",
  "CANCHAS DEPORTIVAS", "JUEGOS INFANTILES", "CUBIERTA", "FUMIGACION DE MATAMALEZAS",
  "SOPORTE DE TVS", "TVS", "UPS", "ALUMINIO Y VIDRIO", "PARQUEADEROS",
];

const SEDE_PALETTE = ["#ED5B23", "#2E7D5B", "#3B6EA5", "#8B5CF6", "#C1442D", "#D9A441", "#0891B2", "#BE185D"];
const MESES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const DIAS_SEMANA = ["L", "M", "X", "J", "V", "S", "D"];

/* ============================================================================
   2. UTILIDADES BÁSICAS
   ========================================================================= */

const uid = (p) => `${p}_${Math.random().toString(36).slice(2, 9)}`;

const fmtDate = (d) => {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${y}-${m}-${day}`;
};
const fmtHora = (d) => `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
const mesKey = (fechaISO) => (fechaISO || "").slice(0, 7);          // 'YYYY-MM'
const mesLabel = (key) => {
  if (!key) return "—";
  const [y, m] = key.split("-");
  return `${MESES[Number(m) - 1]} ${y}`;
};
const money = (n) => `$${(Number(n) || 0).toFixed(2)}`;

// Horas entre dos marcas fecha+hora. Si falta la hora asume 00:00.
const horasEntre = (f1, h1, f2, h2) => {
  if (!f1 || !f2) return 0;
  const a = new Date(`${f1}T${h1 || "00:00"}:00`);
  const b = new Date(`${f2}T${h2 || "00:00"}:00`);
  return (b - a) / 3600000;
};

// Texto legible de una duración expresada en días fraccionarios
const duracionTexto = (dias) => {
  if (dias === null || dias === undefined) return "—";
  const h = dias * 24;
  if (h < 1) return `${Math.round(h * 60)} min`;
  if (h < 24) return `${h.toFixed(1)} h`;
  return `${dias.toFixed(1)} d`;
};

/* === 3. MODELO DE DATOS (espejo del Google Sheet) =========================
   sedes · usuarios · planes · ordenes(OT) · solicitudes(SOL) · servicios(SRV)
   Regla: nunca se guarda un nombre de persona, siempre el id de usuario.
   Detalle completo en arquitectura-datos.md
   ======================================================================== */

function seedData() {
  const sedeDefs = [
    { nombre: "Quitumbe", estudiantes: 820, constructor: "Constructora Andina S.A.", fases: ["Fase 1", "Fase 2"], activos: [["Aula 101", "Comedor", "Baños PB"], ["Canchas", "Laboratorio"]] },
    { nombre: "Calderón", estudiantes: 640, constructor: "Constructora Andina S.A.", fases: ["Fase 1", "Fase 2"], activos: [["Aula 201", "Comedor", "Baños PB"], ["Canchas", "Sala de Cómputo"]] },
    { nombre: "Pomasqui", estudiantes: 510, constructor: "Edifica Cía. Ltda.", fases: ["Fase 1"], activos: [["Aula 301", "Comedor", "Biblioteca", "Canchas"]] },
    { nombre: "Valle de los Chillos", estudiantes: 730, constructor: "Edifica Cía. Ltda.", fases: ["Fase 1", "Fase 2"], activos: [["Aula 401", "Comedor"], ["Auditorio", "Canchas", "Baños PB"]] },
  ];

  const sedes = sedeDefs.map((s) => ({
    id: uid("sede"),
    nombre: s.nombre,
    estudiantes: s.estudiantes,
    presupuestoPreventivo: PRESUPUESTO_MENSUAL_SEDE,
    feeServicio: FEE_SERVICIO_SEDE,
    constructor: s.constructor,
    fases: s.fases.map((f, fi) => ({
      id: uid("fase"),
      nombre: f,
      activos: (s.activos[fi] || []).map((a) => ({ id: uid("act"), nombre: a })),
    })),
  }));

  const usuarios = [
    { id: uid("usr"), nombre: "Luis Zambrano", rol: "admin", clave: "admin2026", sedeIds: [] },
    { id: uid("usr"), nombre: "Cristian Vargas", rol: "tecnico", clave: "campo2026", sedeIds: [sedes[0].id, sedes[1].id] },
    { id: uid("usr"), nombre: "Juan", rol: "tecnico", clave: "juan2026", sedeIds: [sedes[2].id, sedes[3].id] },
    { id: uid("usr"), nombre: "Patricia Mejía", rol: "solicitante", clave: "quitumbe26", sedeIds: [sedes[0].id] },
    { id: uid("usr"), nombre: "Andrea Castro", rol: "solicitante", clave: "calderon26", sedeIds: [sedes[1].id] },
  ];
  const admin = usuarios[0], cristian = usuarios[1], juan = usuarios[2];
  const patricia = usuarios[3], andrea = usuarios[4];

  const flat = flattenActivos(sedes);
  const hoy = new Date();
  const dias = (n) => fmtDate(new Date(Date.now() + n * 86400000));

  const planDefs = [
    { tarea: "Revisión de luminarias", cat: "EQUIPOS MENORES", frec: "Mensual", dur: [30, "minutos"],
      proc: "1. Verificar cada luminaria.\n2. Reemplazar focos quemados.\n3. Limpiar difusores.\n4. Registrar cambios." },
    { tarea: "Limpieza de canaletas", cat: "CANALETAS", frec: "Trimestral", dur: [45, "minutos"],
      proc: "1. Retirar hojas y sedimento.\n2. Verificar obstrucciones y fugas.\n3. Confirmar caída de agua libre." },
    { tarea: "Chequeo de grifería", cat: "SISTEMA HIDRAULICOS Y SANITARIOS", frec: "Mensual", dur: [20, "minutos"],
      proc: "1. Revisar llaves y sifones.\n2. Ajustar o cambiar empaques.\n3. Verificar presión y drenaje." },
    { tarea: "Revisión de extintores", cat: "SISTEMA CONTRA INCENDIOS", frec: "Trimestral", dur: [20, "minutos"],
      proc: "1. Verificar presión del manómetro.\n2. Revisar fecha de recarga.\n3. Confirmar señalización y acceso." },
    { tarea: "Inspección de cubierta", cat: "CUBIERTA", frec: "Semestral", dur: [2, "horas"],
      proc: "1. Revisar planchas y fijaciones.\n2. Buscar filtraciones u óxido.\n3. Registrar hallazgos con foto." },
    { tarea: "Mantenimiento de tablero eléctrico", cat: "EQUIPOS MENORES", frec: "Mensual", dur: [45, "minutos"],
      pasos: [
        ["texto", "Pasos para mantenimiento mensual en sistemas de MT"],
        ["check", "Desconectar breaker principal"],
        ["check", "Limpieza interna de gabinete y borneras"],
        ["check", "Reajuste de conexiones a torque nominal"],
        ["numero", "Voltaje Línea 1", "V"],
        ["numero", "Corriente Línea 1", "A"],
        ["numero", "Temperatura de barraje", "°C"],
        ["validacion", "Temperatura de conexiones dentro de rango"],
        ["validacion", "Señalización y rotulado legible"],
        ["estado", "Estado de caja térmica"],
        ["estado", "Estado general del tablero"],
      ] },
  ];

  const planes = planDefs.map((p, i) => {
    const aplic = [flat[i % flat.length], flat[(i + 4) % flat.length]].filter(Boolean).map((a, k) => ({
      sedeId: a.sedeId, faseId: a.faseId, activoId: a.activoId,
      fechaInicial: dias(-(60 + i * 12 + k * 5)),
    }));
    const pasos = p.pasos
      ? p.pasos.map(([tipo, texto, unidad]) => ({ id: uid("paso"), tipo, texto, unidad: unidad || "" }))
      : pasosDesdeTexto(p.proc);
    return {
      id: uid("plan"), tarea: p.tarea, procedimientoPasos: pasos, categoria: p.cat,
      frecuencia: p.frec, duracionValor: p.dur[0], duracionUnidad: p.dur[1],
      aplicaciones: aplic,
    };
  });

  // Órdenes preventivas: algunas completadas (dan historial + costo), una en curso
  const ordenes = [];
  const mkOT = (n, plan, ap, estado, fecha, tecnicoId) => ({
    id: uid("ot"),
    codigo: `OT-${String(n).padStart(4, "0")}`,
    planId: plan.id, tarea: plan.tarea, checklist: checklistDesdePasos(plan.procedimientoPasos),
    categoria: plan.categoria, frecuencia: plan.frecuencia,
    duracionValor: plan.duracionValor, duracionUnidad: plan.duracionUnidad,
    sedeId: ap.sedeId, faseId: ap.faseId, activoId: ap.activoId,
    tecnicoId, fechaProgramada: fecha,
    fechaCompletada: estado === "completada" ? fecha : "",
    estado, observaciones: "", foto: "",
    materiales: [], materialesEstado: "",
    consumos: [], createdAt: fecha,
  });

  const ot1 = mkOT(1, planes[0], planes[0].aplicaciones[0], "completada", dias(-25), cristian.id);
  ot1.consumos = [{ id: uid("con"), stockId: "", nombre: "Foco LED 18W", unidad: "u", cantidad: 4, costoUnitario: 4.5, fecha: dias(-25) }];
  ordenes.push(ot1);
  ordenes.push(mkOT(2, planes[1], planes[1].aplicaciones[0], "completada", dias(-18), cristian.id));
  ordenes.push(mkOT(3, planes[2], planes[2].aplicaciones[0], "en_proceso", dias(0), cristian.id));
  ordenes.push(mkOT(4, planes[3], planes[3].aplicaciones[1], "programada", dias(4), juan.id));

  // Solicitudes correctivas
  const solDefs = [
    { act: 0, sol: patricia.id, desc: "Foco quemado en el aula, afecta visibilidad en la tarde.", crit: "media", estado: "pendiente", d: -1 },
    { act: 1, sol: patricia.id, desc: "Grifo del comedor gotea constantemente.", crit: "alta", estado: "en_proceso", d: -4, prog: 0, tec: cristian.id },
    { act: 2, sol: patricia.id, desc: "Puerta de baño con bisagra suelta.", crit: "baja", estado: "completada", d: -12, cierre: 3, calif: 5, tec: cristian.id,
      cons: [{ nombre: "Bisagra 3\"", cantidad: 2, unidad: "u", costoUnitario: 3.25 }] },
    { act: 5, sol: andrea.id, desc: "Tomacorriente sin funcionar en sala de cómputo.", crit: "critico", estado: "pendiente", d: 0 },
    { act: 6, sol: andrea.id, desc: "Mancha de humedad en el techo.", crit: "media", estado: "programada", d: -6, prog: 0, tec: cristian.id },
    { act: 4, sol: patricia.id, desc: "Malla de la cancha con rotura.", crit: "", estado: "pendiente", d: -9 },
    { act: 3, sol: andrea.id, desc: "Cerradura del aula no cierra bien.", crit: "media", estado: "completada", d: -3, cierre: 3, prog: -1, tec: cristian.id,
      cons: [{ nombre: "Cerradura pomo", cantidad: 1, unidad: "u", costoUnitario: 14 }] },
  ];

  const solicitudes = solDefs.map((s, i) => {
    const a = flat[s.act % flat.length];
    const f = new Date(Date.now() + s.d * 86400000);
    return {
      id: uid("sol"),
      codigo: `SOL-${String(i + 1).padStart(4, "0")}`,
      sedeId: a.sedeId, faseId: a.faseId, activoId: a.activoId,
      descripcion: s.desc, criticidad: s.crit,
      solicitanteId: s.sol, fecha: fmtDate(f), hora: fmtHora(f),
      estado: s.estado,
      tecnicoId: s.tec || "", fechaProgramada: s.tec ? dias(s.prog ?? s.d) : "",
      fechaCompletada: s.estado === "completada" ? dias(s.d + (s.cierre ?? 2)) : "",
      horaCompletada: s.estado === "completada" ? (s.horaCierre || "15:30") : "",
      observaciones: "", foto: "", resolucion: s.estado === "completada" ? "Se ajustó y lubricó la bisagra." : "",
      materiales: [], materialesEstado: "",
      consumos: (s.cons || []).map((c) => ({ ...c, id: uid("con"), stockId: "", fecha: dias(s.d + (s.cierre ?? 2)) })),
      calificacion: s.calif || 0, comentarioCalif: "",
    };
  });

  /* Stock por sede: insumos de uso frecuente ya comprados. El técnico los
     consume en preventivos sin pasar por aprobación; el consumo descuenta
     existencias y carga el valor al presupuesto de la sede. */
  const stockBase = [
    ["Foco LED 18W", "u", 24, 4.5, 6],
    ["Empaque de grifería", "u", 40, 1.2, 10],
    ["Silicona sanitaria", "tubo", 8, 6.8, 3],
    ["Cinta teflón", "rollo", 15, 0.9, 5],
    ["Bisagra 3\"", "u", 12, 3.25, 4],
    ["Pintura látex blanco", "galón", 5, 22.0, 2],
  ];
  const stock = [];
  sedes.forEach((sd, si) => {
    stockBase.forEach((b, bi) => {
      stock.push({
        id: uid("stk"), sedeId: sd.id, nombre: b[0], unidad: b[1],
        cantidad: Math.max(0, b[2] - si * 3 - bi), costoUnitario: b[3], minimo: b[4],
      });
    });
  });

  // Servicios externos de especialidad (presupuesto digitado a mano)
  const servicios = [
    {
      id: uid("srv"), codigo: "SRV-0001",
      sedeId: flat[0].sedeId, faseId: flat[0].faseId, activoId: flat[0].activoId,
      trabajo: "Mantenimiento y recarga de aire acondicionado",
      detalle: "Revisión de compresor y presiones, recarga de gas refrigerante, cambio de filtros y limpieza de serpentines en las tres unidades del laboratorio.",
      tipoProveedor: "Climatización / HVAC",
      proveedor: "Clima Andino S.A.", presupuesto: 180, presupuestoAprobado: 180,
      fecha: dias(-8), estado: "programada", observaciones: "",
    },
    {
      id: uid("srv"), codigo: "SRV-0002",
      sedeId: flat[6].sedeId, faseId: flat[6].faseId, activoId: flat[6].activoId,
      trabajo: "Certificación anual contra incendios",
      detalle: "Prueba hidrostática de extintores, verificación de detectores y pulsadores, revisión de gabinetes y emisión del certificado ante el Cuerpo de Bomberos.",
      tipoProveedor: "Sistema contra incendios",
      proveedor: "Fire Tech Ecuador", presupuesto: 240, presupuestoAprobado: 240,
      fecha: dias(12), estado: "programada", observaciones: "",
    },
    {
      // Recién solicitado: sin proveedor todavía, esperando al cliente
      id: uid("srv"), codigo: "SRV-0003",
      sedeId: flat[3].sedeId, faseId: flat[3].faseId, activoId: flat[3].activoId,
      trabajo: "Reparación de bomba de agua potable",
      detalle: "Revisión de sello mecánico y rodamientos, cambio de empaques, alineación del acople y prueba de caudal a presión nominal. Incluye informe de estado del motor y recomendación de reemplazo si aplica.",
      tipoProveedor: "Obra civil / albañilería",
      proveedor: "", presupuesto: 320, presupuestoAprobado: null,
      fecha: "", estado: "por_aprobar", observaciones: "",
      createdAt: dias(-2),
    },
  ];

  return {
    sedes, usuarios, planes, ordenes, solicitudes, servicios, stock,
    categorias: CATEGORIAS_BASE,
    otCounter: ordenes.length + 1,
    solCounter: solicitudes.length + 1,
    srvCounter: servicios.length + 1,
  };
}

/* ============================================================================
   4. LÓGICA DE DOMINIO  (funciones puras — trasladables a Apps Script)
   ========================================================================= */

// --- Jerarquía ---
function flattenActivos(sedes) {
  const out = [];
  (sedes || []).forEach((sede) =>
    (sede.fases || []).forEach((fase) =>
      (fase.activos || []).forEach((act) =>
        out.push({
          sedeId: sede.id, sedeNombre: sede.nombre,
          faseId: fase.id, faseNombre: fase.nombre,
          activoId: act.id, activoNombre: act.nombre,
        })
      )
    )
  );
  return out;
}

function ubicacionTexto(sedes, { sedeId, faseId, activoId }) {
  const sede = (sedes || []).find((s) => s.id === sedeId);
  if (!sede) return "—";
  const fase = (sede.fases || []).find((f) => f.id === faseId);
  if (!fase) return `Sede completa · ${sede.nombre}`;
  const act = (fase.activos || []).find((a) => a.id === activoId);
  if (!act) return `${fase.nombre} completa · ${sede.nombre}`;
  return `${act.nombre} · ${fase.nombre} · ${sede.nombre}`;
}

const sedeNombre = (sedes, id) => (sedes || []).find((s) => s.id === id)?.nombre || "—";
const sedeColor = (sedes, id) => {
  const i = (sedes || []).findIndex((s) => s.id === id);
  return SEDE_PALETTE[i >= 0 ? i % SEDE_PALETTE.length : 0];
};

// --- Usuarios ---
const usuarioNombre = (usuarios, id) => (usuarios || []).find((u) => u.id === id)?.nombre || "Sin asignar";
const tecnicosDeSede = (usuarios, sedeId) =>
  (usuarios || []).filter((u) => u.rol === "tecnico" && (u.sedeIds || []).includes(sedeId));
// Sedes visibles según rol: admin y cliente ven todas
const sedesVisibles = (data, user) =>
  user.rol === "admin" || user.rol === "cliente"
    ? data.sedes
    : data.sedes.filter((s) => (user.sedeIds || []).includes(s.id));

// --- Costos de actividad: lo consumido de bodega ---
/* Consumo de stock: se carga al presupuesto de inmediato, sin aprobación,
   porque el material ya estaba comprado y en bodega. */
function costoConsumos(item) {
  return (item?.consumos || []).reduce((s, c) => s + (Number(c.cantidad) || 0) * (Number(c.costoUnitario) || 0), 0);
}

/* Movimiento de bodega (bitácora del material). Se agrega a data.stockMovPend en el mismo cambio que modifica la
   existencia; al guardar viaja a la tabla stock_movimientos y deja de estar pendiente. El id lo pone quien lo crea
   (determinístico cuando viene de un consumo o compra) para que repetir el guardado no lo duplique. */
const nuevoMovStock = ({ id, reg, tipo, delta, antes, despues, orden, usuario, detalle }) => ({
  id: id || uid("mov"), stockId: reg.id, sedeId: reg.sedeId || "", tipo, delta, antes, despues,
  fecha: fmtDate(new Date()), hora: fmtHora(new Date()),
  ordenId: orden?.id || "", ordenCodigo: orden?.codigo || "", detalle: detalle || "", usuarioId: usuario?.id || "",
});
const conMovStock = (d, movs) => (movs.length ? { ...d, stockMovPend: [...(d.stockMovPend || []), ...movs] } : d);

// Mes contable de una actividad: cuando se completó, si no cuando está programada
const mesContable = (item) => mesKey(item.fechaCompletada || item.fechaProgramada || item.fecha);

/* --- PRESUPUESTO: gastado = consumo de bodega; proyección = extrapolación
   por avance del mes. Servicios aparte. --- */

const presupuestoDeSede = (data, sedeId) => {
  const s = (data.sedes || []).find((x) => x.id === sedeId);
  return Number(s?.presupuestoPreventivo ?? PRESUPUESTO_MENSUAL_SEDE) || 0;
};

function actividadesDeSedeMes(data, sedeId, mes) {
  // Se marca el tipo para que el popup de detalle sepa qué está mostrando
  const todas = [
    ...(data.ordenes || []).map((o) => ({ ...o, tipo: "preventivo" })),
    ...(data.solicitudes || []).map((s) => ({ ...s, tipo: "correctivo", tarea: s.tarea || s.descripcion })),
    /* Servicios: su consumo de bodega también carga al presupuesto (p. ej. el
       material gastado mientras era correctivo). Sin fecha programada todavía,
       se ubican por la fecha del reporte o de creación. */
    ...(data.servicios || []).map((x) => ({
      ...x, tipo: "servicio", tarea: tituloServicio(x), fechaProgramada: x.fecha || x.fechaReporte || x.createdAt || "",
    })),
  ];
  return todas.filter((a) => a.sedeId === sedeId && mesContable(a) === mes);
}

/* Un servicio pertenece al mes de su fecha programada; si aún no la tiene
   (está en aprobación), al de su creación. Los rechazados no cuentan. */
const mesServicio = (s) => mesKey(s.fecha || s.createdAt || "");
const serviciosDeSedeMes = (data, sedeId, mes) =>
  (data.servicios || []).filter((s) => s.sedeId === sedeId && s.estado !== "rechazada" && mesServicio(s) === mes);

/* En los costos del Dashboard solo cuenta lo ejecutado: el servicio suelto completado
   y las líneas de servicio ya ejecutadas dentro de una orden. Lo valorado, aprobado o
   programado que aún no se hizo no suma. */
const detalleServiciosEjecutadosSedeMes = (data, sedeId, mes) => [
  ...serviciosDeSedeMes(data, sedeId, mes).filter((x) => x.estado === "completada" && costoServicio(x) > 0).map((x) => ({
    key: `srv:${x.id}`, codigo: x.codigo || "Servicio", sedeId, detalle: [x.tipoProveedor, x.proveedor, x.trabajo || x.detalle || x.descripcion].filter(Boolean).join(" · ") || "Servicio",
    fecha: x.fechaCompletada || x.fecha || "", valor: costoServicio(x),
  })),
  ...[...(data.ordenes || []), ...(data.solicitudes || [])].filter((o) => o.sedeId === sedeId && mesContable(o) === mes)
    .flatMap((o) => (o.serviciosReq || []).filter((l) => l.estado === "ejecutado" && totalLinea(l) > 0).map((l) => ({
      key: `lin:${o.id}:${l.id}`, codigo: o.codigo || "Orden", sedeId, detalle: `${l.tipo} · ${l.detalle}${Number(l.cantidad) > 1 ? ` × ${l.cantidad}` : ""}`,
      fecha: l.ejecutadoEn || o.fechaCompletada || o.fechaProgramada || o.fecha || "", valor: totalLinea(l),
    }))),
];
const costoServiciosEjecutadosSedeMes = (data, sedeId, mes) =>
  serviciosDeSedeMes(data, sedeId, mes).filter((x) => x.estado === "completada").reduce((a, x) => a + costoServicio(x), 0)
  + costoLineasSedeMes(data, sedeId, mes);

/* Servicios externos que van como líneas dentro de la orden: cuentan en el mes
   de la orden (cuando se completó o está programada) por su valor desde que se
   valoran; lo rechazado no suma. */
const costoLineasSedeMes = (data, sedeId, mes) =>
  [...(data.ordenes || []), ...(data.solicitudes || [])]
    .filter((o) => o.sedeId === sedeId && mesContable(o) === mes)
    .reduce((a, o) => a + (o.serviciosReq || []).filter((l) => l.estado === "ejecutado").reduce((b, l) => b + totalLinea(l), 0), 0);

function presupuestoSedeMes(data, sedeId, mes) {
  const acts = actividadesDeSedeMes(data, sedeId, mes);
  const gastado = acts.reduce((s, a) => s + costoConsumos(a), 0);

  const servicios = serviciosDeSedeMes(data, sedeId, mes);
  const costoServicios = costoServiciosEjecutadosSedeMes(data, sedeId, mes);

  const presupuesto = presupuestoDeSede(data, sedeId);
  const disponible = presupuesto - gastado;
  const pct = presupuesto > 0 ? (gastado / presupuesto) * 100 : 0;

  // Proyección: solo tiene sentido para el mes en curso
  const hoy = new Date();
  const esMesActual = mes === mesKey(fmtDate(hoy));
  const diasMes = new Date(hoy.getFullYear(), hoy.getMonth() + 1, 0).getDate();
  const avanceMes = esMesActual ? hoy.getDate() / diasMes : 1;
  const proyeccion = avanceMes > 0 ? gastado / avanceMes : gastado;

  let estado = "ok";
  if (gastado > presupuesto) estado = "excedido";
  else if (pct >= 80 || (esMesActual && proyeccion > presupuesto)) estado = "riesgo";

  return {
    sedeId, mes, presupuesto, gastado, disponible,
    costoServicios, servicios: servicios.length,
    pct, proyeccion, esMesActual, avanceMes, estado,
    actividades: acts.length,
  };
}

function presupuestoGlobalMes(data, mes) {
  const porSede = (data.sedes || []).map((s) => ({ ...presupuestoSedeMes(data, s.id, mes), nombre: s.nombre }));
  const suma = (k) => porSede.reduce((acc, p) => acc + p[k], 0);
  const presupuesto = suma("presupuesto");
  const gastado = suma("gastado");
  return {
    mes, porSede, presupuesto, gastado,
    costoServicios: suma("costoServicios"),
    disponible: presupuesto - gastado,
    pct: presupuesto > 0 ? (gastado / presupuesto) * 100 : 0,
    excedidas: porSede.filter((p) => p.estado === "excedido").length,
    enRiesgo: porSede.filter((p) => p.estado === "riesgo").length,
  };
}

/* --- KPIs: MTBF = días ÷ nº correctivos; MTTR = promedio de días de cierre;
   costo/estudiante = (preventivo + correctivo + servicios) ÷ estudiantes --- */
/* Mes de cierre de una solicitud (null si sigue abierta). */
const mesCierre = (s) => (s.estado === "completada" ? mesKey(s.fechaCompletada || s.fechaProgramada || s.fecha) : null);

/* Solicitudes que seguían abiertas al terminar el mes: reportadas hasta ese
   mes y no cerradas dentro de él. Para el mes en curso son las abiertas hoy. */
const abiertasAlCierre = (data, sedeIds, mes) => (data.solicitudes || []).filter((s) =>
  sedeIds.includes(s.sedeId) && s.fecha && mesKey(s.fecha) <= mes && !(mesCierre(s) && mesCierre(s) <= mes));

/* Solicitudes que atiende infraestructura: no suman en los indicadores de tiempo
   (MTBF, MTTR, MTTA). Lo consumido sí cuenta en costos y presupuesto. */
const esInfra = (s) => s?.area === "infraestructura";

function indicadoresMes(data, sedeIds, mes) {
  const enMes = (f) => mesKey(f) === mes;
  const correctivos = (data.solicitudes || []).filter((s) => !esInfra(s) && sedeIds.includes(s.sedeId) && enMes(s.fecha));

  // Días de exposición: si es el mes en curso, solo los días transcurridos
  const hoy = new Date();
  const [y, m] = mes.split("-").map(Number);
  const diasDelMes = new Date(y, m, 0).getDate();
  const esMesActual = mes === mesKey(fmtDate(hoy));
  const diasTranscurridos = esMesActual ? hoy.getDate() : diasDelMes;

  const nFallas = correctivos.length;
  const mtbf = nFallas > 0 ? diasTranscurridos / nFallas : null;

  /* MTTR con precisión de horas (fecha+hora de apertura y de cierre). Cuenta
     las solicitudes cerradas en el mes, aunque se hayan reportado antes: así
     el trabajo se refleja en el mes en que se hizo y los meses ya cerrados
     no cambian cuando se finaliza algo atrasado. */
  const cerradasMes = (data.solicitudes || []).filter((s) => !esInfra(s) && sedeIds.includes(s.sedeId) && mesCierre(s) === mes);
  const cerrados = cerradasMes.filter((s) => s.fechaCompletada && s.fecha);
  const diasDe = (s) => Math.max(0, horasEntre(s.fecha, s.hora, s.fechaCompletada, s.horaCompletada) / 24);
  const mttr = cerrados.length > 0
    ? cerrados.reduce((acc, s) => acc + diasDe(s), 0) / cerrados.length
    : null;

  /* MTTA en días: de la solicitud a que se inicia la orden. Cuenta en el mes en
     que se inició (como el MTTR, el trabajo se refleja cuando se hizo). */
  const atendidas = (data.solicitudes || []).filter((s) => !esInfra(s) && sedeIds.includes(s.sedeId)).map((s) => ({ s, t: tiemposOrden(s, "correctivo") }))
    .filter(({ t }) => t.mtta != null && t.atendidaEn != null && mesKey(fmtDate(new Date(t.atendidaEn))) === mes);
  const horasMtta = (xs) => (xs.length ? xs.reduce((a, x) => a + x.t.mtta, 0) / xs.length / 86400000 : null);
  const mtta = horasMtta(atendidas);

  /* Desglose por criticidad: cada nivel se compara contra su propia meta.
     Sin esto, las novedades de baja criticidad (que esperan materiales o
     planificación) arrastran el promedio y el servicio se ve peor de lo
     que realmente responde en lo urgente. */
  const porCriticidad = CRITICIDAD_IDS.map((id) => {
    const delNivel = correctivos.filter((s) => (s.criticidad || "media") === id);
    const cerradosNivel = cerrados.filter((s) => (s.criticidad || "media") === id);
    return {
      id,
      label: CRITICIDAD[id].label,
      meta: META_MTTR[id],
      fallas: delNivel.length,
      cerrados: cerradosNivel.length,
      cerradosLista: cerradosNivel,
      mttr: cerradosNivel.length > 0
        ? cerradosNivel.reduce((acc, s) => acc + diasDe(s), 0) / cerradosNivel.length
        : null,
      mtbf: delNivel.length > 0 ? diasTranscurridos / delNivel.length : null,
    };
  });
  const porCriticidadMtta = CRITICIDAD_IDS.map((id) => {
    const delNivel = atendidas.filter(({ s }) => (s.criticidad || "media") === id);
    return { id, label: CRITICIDAD[id].label, meta: META_MTTR[id], cerrados: delNivel.length, cerradosLista: delNivel.map((x) => x.s), fallas: delNivel.length, mttr: horasMtta(delNivel) };
  });
  // El MTTA por criticidad también viaja en el desglose general (tabla de confiabilidad del reporte)
  porCriticidad.forEach((c) => { const m = porCriticidadMtta.find((x) => x.id === c.id); c.mtta = m?.mttr ?? null; c.atendidos = m?.cerrados || 0; });

  /* Costos del mes.
     Costo por estudiante = fee de servicio + materiales + servicios externos.
     El presupuesto mensual de $100/sede aplica SOLO a materiales. */
  let costoFee = 0, costoPreventivo = 0, costoCorrectivo = 0, costoServicios = 0;
  let estudiantes = 0;
  sedeIds.forEach((id) => {
    const sede = (data.sedes || []).find((s) => s.id === id);
    (data.ordenes || []).forEach((o) => {
      if (o.sedeId === id && mesContable(o) === mes) costoPreventivo += costoConsumos(o);
    });
    (data.solicitudes || []).forEach((x) => {
      if (x.sedeId === id && mesContable(x) === mes) costoCorrectivo += costoConsumos(x);
    });
    costoServicios += costoServiciosEjecutadosSedeMes(data, id, mes);
    costoFee += Number(sede?.feeServicio) || 0;
    estudiantes += Number(sede?.estudiantes) || 0;
  });

  const costoMateriales = costoPreventivo + costoCorrectivo;
  const costoTotal = costoFee + costoMateriales + costoServicios;
  const costoPorEstudiante = estudiantes > 0 ? costoTotal / estudiantes : null;

  return {
    mes, nFallas, diasTranscurridos, diasDelMes, mtbf, mttr, cerrados: cerrados.length,
    mtta, atendidas: atendidas.length, porCriticidad, porCriticidadMtta,
    costoFee, costoPreventivo, costoCorrectivo, costoMateriales, costoServicios,
    costoTotal, estudiantes, costoPorEstudiante,
  };
}

/* Suma n meses a una clave 'YYYY-MM'. */
const sumarMeses = (mk, n) => {
  const [y, m] = mk.split("-").map(Number);
  const d = new Date(y, m - 1 + n, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
};

/* Ciclo de una aplicación de plan reconstruido con su historia real:
   - Toca por primera vez en su fecha de inicio (o desde el arranque del
     servicio si no tiene fecha ni ejecuciones); si la fecha de inicio ya pasó,
     cuenta como un mantenimiento hecho.
   - Cada ejecución cubre todos los turnos pendientes hasta su mes: los de
     meses anteriores quedan "cumplidos con atraso" y el de su propio mes,
     cumplido. Así, una mensual de octubre hecha el 5 de noviembre cumple
     octubre (con atraso) y noviembre con esa sola ejecución.
   - El siguiente turno vuelve a contar desde la última ejecución.
   Devuelve qué turnos cubrió cada ejecución y desde cuándo hay algo
   pendiente sin cubrir. */
function cicloAplicacion(plan, ap, ordenesApp, inicioMes) {
  const paso = FRECUENCIA_MESES[plan.frecuencia] || 3;
  const fechas = ordenesApp.filter((o) => o.estado === "completada").map((o) => o.fechaCompletada || o.fechaProgramada).filter(Boolean);
  if (fechaInicialRealizada(ap)) fechas.push(ap.fechaInicial);
  const meses = [...new Set(fechas.map(mesKey))].sort();
  let pendienteDesde = fechaInicialRealizada(ap) ? null
    : ap.fechaInicial ? mesKey(ap.fechaInicial)
    : [inicioMes, meses[0]].filter(Boolean).sort()[0] || null;
  const turnos = new Map();       // mes del turno → mes de la ejecución que lo cubrió
  const ejecuciones = new Map();  // mes de ejecución → { atrasada }
  meses.forEach((em) => {
    if (pendienteDesde === null || em < pendienteDesde) {
      ejecuciones.set(em, { atrasada: false });
    } else {
      let atrasada = false;
      for (let t = pendienteDesde; t <= em; t = sumarMeses(t, paso)) {
        turnos.set(t, em);
        if (t < em) atrasada = true;
      }
      ejecuciones.set(em, { atrasada });
    }
    pendienteDesde = sumarMeses(em, paso);
  });
  return { turnos, ejecuciones, pendienteDesde };
}

/* Estado de una aplicación en un mes, según el ciclo:
   - completada: se ejecutó en ese mes (atrasada si recuperó turnos previos);
   - atraso: tocaba y se cumplió después (mes ya cerrado);
   - noRealizada: tocaba, el mes ya cerró y sigue sin hacerse;
   - enEjecucion / sinProgramar: tocaba (o viene atrasada) en el mes en curso
     o futuro, con o sin orden abierta.
   null si en ese mes no le tocaba nada. */
function estadoAplicacionMes(ciclo, mes, mesActual, hayAbierta) {
  const ej = ciclo.ejecuciones.get(mes);
  if (ej) return { tipo: "completada", atrasada: ej.atrasada };
  const pendiente = ciclo.pendienteDesde !== null && ciclo.pendienteDesde <= mes;
  if (pendiente) {
    const atrasada = ciclo.pendienteDesde < mes;
    if (mes < mesActual) return { tipo: "noRealizada", atrasada };
    return { tipo: hayAbierta ? "enEjecucion" : "sinProgramar", atrasada };
  }
  let cubierta = null, atrasada = false;
  ciclo.turnos.forEach((c, t) => { if (t <= mes && c > mes) { cubierta = !cubierta || c < cubierta ? c : cubierta; if (t < mes) atrasada = true; } });
  return cubierta ? { tipo: "atraso", atrasada, cubiertaEn: cubierta } : null;
}

/* Cumplimiento del plan preventivo en un mes: cada aplicación de plan (un
   activo con un preventivo asignado) cae en una sola categoría según lo que
   realmente pasó en ese mes (ver estadoAplicacionMes). Las tareas que vienen
   atrasadas de meses anteriores cuentan en el mes como pendientes hasta que
   se hagan. Un mes cerrado no cambia porque luego se reprograme o se haga
   tarde lo que le tocaba: lo hecho después aparece como "cumplida con
   atraso" y no suma al cumplimiento de ese mes. */
function avancePlan(data, sedeIds, mes) {
  let sinProgramar = 0, enEjecucion = 0, completadas = 0, noRealizadas = 0, conAtraso = 0, atrasadas = 0;
  const mesActual = mesKey(fmtDate(new Date()));
  const inicioMes = primerMesConDatos(data, null);

  (data.planes || []).forEach((plan) => {
    (plan.aplicaciones || []).forEach((ap) => {
      if (!sedeIds.includes(ap.sedeId)) return;
      const todas = ordenesDeAplicacion(data, plan, ap);
      const est = estadoAplicacionMes(cicloAplicacion(plan, ap, todas, inicioMes), mes, mesActual,
        todas.some((o) => ESTADOS_ABIERTOS.includes(o.estado)));
      if (!est) return;
      if (est.tipo === "completada") completadas++;
      else if (est.tipo === "enEjecucion") enEjecucion++;
      else if (est.tipo === "sinProgramar") sinProgramar++;
      else if (est.tipo === "noRealizada") noRealizadas++;
      else if (est.tipo === "atraso") conAtraso++;
      if (est.atrasada && est.tipo !== "completada" && est.tipo !== "atraso") atrasadas++;
    });
  });

  const total = sinProgramar + enEjecucion + completadas + noRealizadas + conAtraso;
  return {
    total, sinProgramar, enEjecucion, completadas, noRealizadas, conAtraso, atrasadas,
    cumplimiento: total > 0 ? (completadas / total) * 100 : null,
    datos: [
      { name: "Completadas", value: completadas, color: COLORS.verde },
      { name: "En Ejecución", value: enEjecucion, color: COLORS.orange },
      { name: "Cumplida con atraso", value: conAtraso, color: COLORS.ambar },
      { name: "Sin Programar", value: sinProgramar, color: COLORS.rojo },
      { name: "No realizada", value: noRealizadas, color: COLORS.vino },
    ].filter((d) => d.value > 0),
  };
}

/* Satisfacción: promedio de las estrellas dadas por los solicitantes en las
   solicitudes ya cerradas de las sedes indicadas. */
function satisfaccion(data, sedeIds) {
  const calificadas = (data.solicitudes || []).filter(
    (s) => sedeIds.includes(s.sedeId) && s.estado === "completada" && Number(s.calificacion) > 0
  );
  const cerradas = (data.solicitudes || []).filter(
    (s) => sedeIds.includes(s.sedeId) && s.estado === "completada"
  ).length;

  const total = calificadas.length;
  const promedio = total > 0 ? calificadas.reduce((a, s) => a + Number(s.calificacion), 0) / total : null;
  const dist = [5, 4, 3, 2, 1].map((n) => ({ n, cant: calificadas.filter((s) => s.calificacion === n).length }));
  return { promedio, total, cerradas, sinCalificar: cerradas - total, dist, calificadas, comentarios: calificadas.filter((s) => s.comentarioCalif) };
}

/* Serie mensual del costo por estudiante. */
/* Primer mes con actividad registrada: sirve para no mostrar meses vacíos
   anteriores al arranque real del servicio (si empezó en agosto, no tiene
   sentido graficar enero a julio en cero). Devuelve null si no hay nada. */
function primerMesConDatos(data, sedeIds) {
  const fechas = [];
  const dentro = (x) => !sedeIds || sedeIds.includes(x.sedeId);
  (data.ordenes || []).forEach((o) => { if (dentro(o)) fechas.push(o.fechaCompletada || o.fechaProgramada); });
  (data.solicitudes || []).forEach((s) => { if (dentro(s)) fechas.push(s.fechaCompletada || s.fecha || s.fechaProgramada); });
  (data.servicios || []).forEach((s) => { if (dentro(s)) fechas.push(s.fechaCompletada || s.fecha); });
  const validas = fechas.filter(Boolean).sort();
  return validas.length ? mesKey(validas[0]) : null;
}

/* La serie arranca en el primer mes con datos (no antes), y como máximo
   "meses" atrás desde el mes elegido. */
function serieCostoEstudiante(data, sedeIds, mesFinal, meses = 6) {
  const [y, m] = mesFinal.split("-").map(Number);
  const inicio = primerMesConDatos(data, sedeIds);
  const out = [];
  for (let i = meses - 1; i >= 0; i--) {
    const d = new Date(y, m - 1 - i, 1);
    const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    if (inicio && k < inicio) continue;
    const kpi = indicadoresMes(data, sedeIds, k);
    out.push({
      mes: MESES[d.getMonth()].slice(0, 3),
      mesKey: k,
      costo: kpi.costoPorEstudiante !== null ? Number(kpi.costoPorEstudiante.toFixed(3)) : 0,
    });
  }
  return out;
}

/* Serie mensual de MTBF y MTTR para el minigráfico de evolución. Arranca en
   el primer mes con datos: los meses previos al inicio del servicio no se
   dibujan en cero, distorsionarían la tendencia. */
function serieConfiabilidad(data, sedeIds, mesFinal, meses = 6) {
  const [y, m] = mesFinal.split("-").map(Number);
  const inicio = primerMesConDatos(data, sedeIds);
  const out = [];
  for (let i = meses - 1; i >= 0; i--) {
    const d = new Date(y, m - 1 - i, 1);
    const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
    if (inicio && k < inicio) continue;
    const kpi = indicadoresMes(data, sedeIds, k);
    out.push({ mes: MESES[d.getMonth()].slice(0, 3), mesKey: k, mtbf: kpi.mtbf, mttr: kpi.mttr, mtta: kpi.mtta });
  }
  return out;
}


/* ============================================================================
   PLAN ANUAL DE MANTENIMIENTO PREVENTIVO
   Proyección visual a 5 años de cada plan sobre cada ubicación donde aplica.
   No genera órdenes ni altera la programación: solo muestra cuándo tocaría
   cada mantenimiento y marca lo ya ejecutado, para demostrar la gestión del
   plan ante el cliente.
   ========================================================================= */

/* Fecha de arranque de una aplicación, en este orden:
   1. la fecha de inicio que se le asignó en el plan;
   2. su primera ejecución real (primera orden completada);
   3. la fecha de creación del plan, y como último recurso el inicio del
      servicio.
   La primera ejecución va antes que la creación: muchos planes se crearon
   (o se les asignó fecha de creación al editarlos) después de haberse
   ejecutado, y proyectar desde ahí corría el ciclo — un semestral hecho en
   agosto aparecía programado en septiembre. */
/* La fecha del plan en cada ubicación tiene dos lecturas:
   - pasada o de hoy: es el último mantenimiento realizado (antes de usar el
     sistema), así que el próximo toca un ciclo después;
   - futura: es el día en que arranca el plan. */
const fechaInicialRealizada = (ap) => !!ap?.fechaInicial && ap.fechaInicial <= fmtDate(new Date());

function inicioAplicacion(plan, ap, inicioServicio, ordenes = []) {
  if (fechaInicialRealizada(ap)) {
    const d = new Date(`${ap.fechaInicial}T00:00:00`);
    d.setMonth(d.getMonth() + (FRECUENCIA_MESES[plan.frecuencia] || 3));
    return fmtDate(d);
  }
  if (ap.fechaInicial) return ap.fechaInicial;
  const primera = ordenes
    .filter((o) => o.planId === plan.id && o.sedeId === ap.sedeId && o.estado === "completada"
      && (o.faseId || "") === (ap.faseId || "") && (o.activoId || "") === (ap.activoId || ""))
    .map((o) => o.fechaCompletada || o.fechaProgramada)
    .filter(Boolean)
    .sort()[0];
  return primera || plan.createdAt || inicioServicio || fmtDate(new Date());
}

/* Meses (0-11) del año pedido en los que toca mantenimiento, según la
   frecuencia del plan, contando desde su fecha de arranque. */
function mesesProyectados(plan, ap, anio, inicioServicio, ordenes = []) {
  const base = inicioAplicacion(plan, ap, inicioServicio, ordenes);
  const paso = FRECUENCIA_MESES[plan.frecuencia] || 3;
  const d0 = new Date(`${base}T00:00:00`);
  if (isNaN(d0)) return [];
  const meses = new Set();
  // Se recorre desde el arranque; 5 años cubren de sobra cualquier consulta
  for (let i = 0; i < (60 / paso) + 12; i++) {
    const d = new Date(d0.getFullYear(), d0.getMonth() + i * paso, 1);
    if (d.getFullYear() > anio) break;
    if (d.getFullYear() === anio) meses.add(d.getMonth());
  }
  return [...meses].sort((a, b) => a - b);
}

/* Cronograma completo: una fila por plan+ubicación, con sus meses proyectados
   y los meses en que realmente se ejecutó (orden completada). */
function cronogramaAnual(data, anio, sedeIds) {
  const inicioServicio = primerMesConDatos(data, null);
  const inicio = inicioServicio ? `${inicioServicio}-01` : null;
  const filas = [];

  (data.planes || []).forEach((plan) => {
    (plan.aplicaciones || []).forEach((ap) => {
      if (sedeIds && !sedeIds.includes(ap.sedeId)) return;
      const proyectados = mesesProyectados(plan, ap, anio, inicio, data.ordenes || []);
      // La fecha cargada en el plan, si ya pasó, es un mantenimiento realizado
      const inicialEnAnio = fechaInicialRealizada(ap) && Number(ap.fechaInicial.slice(0, 4)) === anio;
      if (!proyectados.length && !inicialEnAnio) return;

      /* Ejecutado: órdenes de ese plan y ubicación cerradas dentro del año,
         agrupadas por mes (índice 0-11) con su fecha y código, para poder
         mostrar cuándo se ejecutó cada una. */
      const ejecutados = new Map();
      (data.ordenes || []).forEach((o) => {
        if (o.planId !== plan.id || o.sedeId !== ap.sedeId) return;
        if ((o.faseId || "") !== (ap.faseId || "") || (o.activoId || "") !== (ap.activoId || "")) return;
        if (o.estado !== "completada") return;
        const f = o.fechaCompletada || o.fechaProgramada;
        if (!f || Number(f.slice(0, 4)) !== anio) return;
        const m = Number(f.slice(5, 7)) - 1;
        ejecutados.set(m, [...(ejecutados.get(m) || []), { fecha: f, codigo: o.codigo || "" }]
          .sort((a, b) => a.fecha.localeCompare(b.fecha)));
      });
      if (inicialEnAnio) {
        const m = Number(ap.fechaInicial.slice(5, 7)) - 1;
        ejecutados.set(m, [...(ejecutados.get(m) || []), { fecha: ap.fechaInicial, codigo: "Mantenimiento inicial" }]
          .sort((a, b) => a.fecha.localeCompare(b.fecha)));
      }

      // Última ejecución (de cualquier año) y la próxima según la frecuencia
      const ultima = (data.ordenes || [])
        .filter((o) => o.planId === plan.id && o.sedeId === ap.sedeId && o.estado === "completada"
          && (o.faseId || "") === (ap.faseId || "") && (o.activoId || "") === (ap.activoId || ""))
        .map((o) => o.fechaCompletada || o.fechaProgramada)
        .concat(fechaInicialRealizada(ap) ? [ap.fechaInicial] : [])
        .filter(Boolean).sort().pop() || "";
      const arranque = inicioAplicacion(plan, ap, inicio, data.ordenes || []);
      let proxima = arranque;
      if (ultima) {
        const d = new Date(`${ultima}T00:00:00`);
        d.setMonth(d.getMonth() + (FRECUENCIA_MESES[plan.frecuencia] || 3));
        proxima = fmtDate(d);
      }
      /* Meses ya pasados que tocaban y no se ejecutaron en su mes:
         - "atraso": se ejecutó después. La primera ejecución posterior cubre
           todos los meses atrasados anteriores a ella y cuenta como cumplida
           para cada uno; si cae en un mes que también tocaba (un mensual de
           octubre hecho en noviembre), cumple además ese mes. Una sola
           ejecución basta: el atraso solo queda anotado.
         - "vencida": no se ha vuelto a ejecutar. */
      const mesActual = mesKey(fmtDate(new Date()));
      const ejecucionesTodas = (data.ordenes || [])
        .filter((o) => o.planId === plan.id && o.sedeId === ap.sedeId && o.estado === "completada"
          && (o.faseId || "") === (ap.faseId || "") && (o.activoId || "") === (ap.activoId || ""))
        .map((o) => ({ fecha: o.fechaCompletada || o.fechaProgramada, codigo: o.codigo || "" }))
        .concat(fechaInicialRealizada(ap) ? [{ fecha: ap.fechaInicial, codigo: "Mantenimiento inicial" }] : [])
        .filter((x) => x.fecha)
        .sort((a, b) => a.fecha.localeCompare(b.fecha));
      const atrasos = new Map();   // mes → { estado, fecha, codigo, cubre }
      const recuperaciones = new Set();   // meses con una ejecución que cubre un mes atrasado
      [...proyectados].sort((a, b) => a - b).forEach((p) => {
        const mk = `${anio}-${String(p + 1).padStart(2, "0")}`;
        if (ejecutados.has(p) || mk >= mesActual) return;
        const sig = ejecucionesTodas.find((x) => mesKey(x.fecha) > mk);
        if (!sig) { atrasos.set(p, { estado: "vencida" }); return; }
        const mSig = mesKey(sig.fecha);
        const idx = Number(mSig.slice(5, 7)) - 1;
        // Si se hizo en un mes que no tenía turno propio, esa ejecución no suma una tarea aparte
        if (Number(mSig.slice(0, 4)) === anio && !proyectados.includes(idx)) recuperaciones.add(idx);
        atrasos.set(p, { estado: "atraso", fecha: sig.fecha, codigo: sig.codigo, cubre: true });
      });

      const sede = (data.sedes || []).find((x) => x.id === ap.sedeId);
      const fase = (sede?.fases || []).find((x) => x.id === ap.faseId);
      const activo = (fase?.activos || []).find((x) => x.id === ap.activoId);

      filas.push({
        key: `${plan.id}|${ap.sedeId}|${ap.faseId || ""}|${ap.activoId || ""}`,
        planId: plan.id, tarea: plan.tarea, categoria: plan.categoria, frecuencia: plan.frecuencia,
        sedeId: ap.sedeId, ubicacion: ubicacionTexto(data.sedes, ap),
        lugar: activo ? `${activo.nombre} · ${fase.nombre}` : fase ? `${fase.nombre} completa` : "Sede completa",
        ap, inicio: arranque, fechaInicial: ap.fechaInicial || "", inicialRealizada: fechaInicialRealizada(ap), ultima, proxima,
        proyectados, ejecutados, atrasos, recuperaciones,
      });
    });
  });

  return filas.sort((a, b) =>
    a.ubicacion.localeCompare(b.ubicacion) || a.tarea.localeCompare(b.tarea));
}

const ESTADO_PRESUPUESTO = {
  ok: { label: "Dentro del presupuesto", color: COLORS.verde },
  riesgo: { label: "En riesgo", color: COLORS.ambar },
  excedido: { label: "Excedido", color: COLORS.rojo },
};

// --- Semáforo de pendientes ---
function semaforoPreventivo(item) {
  const base = item.ultimoMantenimiento || item.fechaInicial;
  if (!base) return SEMAFORO[0];
  const ciclo = FRECUENCIA_DIAS[item.frecuencia] || 90;
  const transcurridos = Math.floor((new Date() - new Date(`${base}T00:00:00`)) / 86400000);
  const ratio = transcurridos / ciclo;
  if (ratio < 0.7) return SEMAFORO[1];
  if (ratio < 1.0) return SEMAFORO[2];
  if (ratio < 1.5) return SEMAFORO[3];
  return SEMAFORO[4];
}
const semaforoCorrectivo = (item) =>
  item.criticidad
    ? { label: CRITICIDAD[item.criticidad].label, color: CRITICIDAD[item.criticidad].color, nivel: CRITICIDAD[item.criticidad].nivel }
    : SEMAFORO[0];
const semaforoServicio = (item) => {
  if (!item.fecha) return SEMAFORO[0];
  const dias = Math.floor((new Date(`${item.fecha}T00:00:00`) - new Date()) / 86400000);
  if (dias < 0) return { label: "Atrasado", color: COLORS.rojo, nivel: 4 };
  if (dias <= 7) return { label: "Esta semana", color: COLORS.ambar, nivel: 3 };
  return { label: "Programado", color: COLORS.verde, nivel: 1 };
};

const semaforoDe = (item) =>
  item.tipo === "preventivo" ? semaforoPreventivo(item)
    : item.tipo === "servicio" ? semaforoServicio(item)
    : semaforoCorrectivo(item);
const ordenarPorUrgencia = (items) => [...items].sort((a, b) => semaforoDe(b).nivel - semaforoDe(a).nivel);

/* Desglose en texto de una barra de cumplimiento. */
const resumenAvance = (a) => [
  `${a.total} tareas`, `${a.completadas} completadas`,
  a.enEjecucion ? `${a.enEjecucion} en ejecución` : "",
  a.conAtraso ? `${a.conAtraso} cumplida(s) con atraso` : "",
  a.sinProgramar ? `${a.sinProgramar} sin programar` : "",
  a.noRealizadas ? `${a.noRealizadas} no realizada(s)` : "",
  a.atrasadas ? `${a.atrasadas} atrasada(s) de meses anteriores` : "",
].filter(Boolean).join(" · ");

/* Órdenes de una aplicación de plan (mismo plan, sede, fase y activo). */
const ordenesDeAplicacion = (data, plan, ap) => (data.ordenes || []).filter(
  (o) => o.planId === plan.id && o.sedeId === ap.sedeId && o.faseId === ap.faseId && o.activoId === ap.activoId
);

/* Criterio único de "preventivo pendiente de programar". Lo usan
   getPendientes (Programación, Actividades) y avancePlan (Dashboard,
   reportes), para que todas las vistas coincidan en qué falta programar.
   Toca en el mes indicado (por defecto el actual) si su próxima fecha cae
   dentro de ese mes o ya pasó; lo del mes siguiente no se adelanta.
   Devuelve la última orden completada si está pendiente, o false si no. */
function preventivoPendiente(plan, rel, mes = mesKey(fmtDate(new Date())), ap = null) {
  // Con una orden abierta (en cualquier fecha) ya está programado
  if (rel.some((o) => ESTADOS_ABIERTOS.includes(o.estado))) return false;
  const ultima = rel
    .filter((o) => o.estado === "completada")
    .sort((a, b) => (a.fechaCompletada < b.fechaCompletada ? 1 : -1))[0];

  /* Último mantenimiento: la orden completada más reciente o, si es
     posterior (o no hay órdenes), la fecha del plan cuando ya pasó: esa
     fecha cuenta como un mantenimiento realizado antes del sistema. */
  const inicialHecha = fechaInicialRealizada(ap) ? ap.fechaInicial : "";
  const ultimaFecha = [ultima?.fechaCompletada || "", inicialHecha].sort().pop();

  /* Sin mantenimiento previo y con fecha de inicio futura: no toca todavía.
     Aparece como pendiente cuando llega el mes de inicio. */
  if (!ultimaFecha && ap?.fechaInicial && mesKey(ap.fechaInicial) > mes) return false;

  /* Si su próxima fecha cae después del mes, no toca aún: aparecerá como
     pendiente cuando llegue el mes en que vence. */
  if (ultimaFecha) {
    // Por meses, igual que el plan anual: un semestral de abril toca en octubre
    const proxima = new Date(`${mesKey(ultimaFecha)}-01T00:00:00`);
    proxima.setMonth(proxima.getMonth() + (FRECUENCIA_MESES[plan.frecuencia] || 3));
    if (mesKey(fmtDate(proxima)) > mes) return false;
  }
  return { ultima, ultimaFecha };
}

/* --- Pendientes: preventivo sin OT abierta (reaparece tras completarse) +
   correctivo en estado 'pendiente' --------------------------------------- */
/* Siguiente número de un tipo de orden (SOL, OT, SRV). Se calcula al
   guardar, sobre los datos más recientes, y nunca por debajo del código más
   alto que ya existe: así dos altas casi seguidas no repiten número aunque el
   contador del dispositivo esté atrasado. */
const CONTADOR_DE = { SOL: "solCounter", OT: "otCounter", SRV: "srvCounter" };
function siguienteNumero(d, prefijo) {
  const re = new RegExp(`^${prefijo}-(\\d+)$`);
  let max = 0;
  ["solicitudes", "servicios", "ordenes"].forEach((col) => (d[col] || []).forEach((x) => {
    const m = re.exec(x.codigo || "");
    if (m) max = Math.max(max, Number(m[1]));
  }));
  return Math.max(Number(d[CONTADOR_DE[prefijo]]) || 1, max + 1);
}
const codigoDe = (prefijo, n) => `${prefijo}-${String(n).padStart(4, "0")}`;

function getPendientes(data) {
  const items = [];

  (data.planes || []).forEach((plan) => {
    (plan.aplicaciones || []).forEach((ap) => {
      const pend = preventivoPendiente(plan, ordenesDeAplicacion(data, plan, ap), undefined, ap);
      if (!pend) return;
      const { ultimaFecha } = pend;

      items.push({
        key: `${plan.id}|${ap.sedeId}|${ap.faseId}|${ap.activoId}`,
        tipo: "preventivo",
        planId: plan.id, tarea: plan.tarea, procedimientoPasos: plan.procedimientoPasos,
        categoria: plan.categoria, frecuencia: plan.frecuencia,
        duracionValor: plan.duracionValor, duracionUnidad: plan.duracionUnidad,
        sedeId: ap.sedeId, faseId: ap.faseId, activoId: ap.activoId,
        fechaInicial: ap.fechaInicial,
        ultimoMantenimiento: ultimaFecha || null,
      });
    });
  });

  (data.servicios || []).forEach((sv) => {
    // Solo lo que el cliente ya aprobó: lo demás sigue en trámite en Servicios
    if (!["aprobada", "programada", "en_proceso", "espera"].includes(sv.estado)) return;
    items.push({
      key: `srv|${sv.id}`,
      tipo: "servicio",
      servicioId: sv.id, codigo: sv.codigo,
      tarea: tituloServicio(sv), proveedor: sv.proveedor,
      presupuesto: sv.presupuesto, fecha: sv.fecha, estadoServicio: sv.estado,
      sedeId: sv.sedeId, faseId: sv.faseId, activoId: sv.activoId,
    });
  });

  (data.solicitudes || []).forEach((s) => {
    if (s.estado !== "pendiente" || esInfra(s)) return;   // infraestructura no entra al ciclo de programación
    items.push({
      key: `sol|${s.id}`,
      tipo: "correctivo",
      solicitudId: s.id, codigo: s.codigo,
      tarea: s.descripcion, criticidad: s.criticidad,
      solicitanteId: s.solicitanteId, fecha: s.fecha, hora: s.hora,
      // La foto y el detalle viajan al pendiente: el técnico necesita verlos
      // antes de activar, para saber qué llevar y cuánto tiempo estimar
      fotoSolicitante: s.fotoSolicitante || "", fotosSolicitante: s.fotosSolicitante || [], descripcion: s.descripcion,
      sedeId: s.sedeId, faseId: s.faseId, activoId: s.activoId,
      necesidades: s.necesidades || [],
    });
  });

  return items;
}

// Actividades asignadas a un técnico (preventivas + correctivas, incluidas
// las que aún están sin programar: desde que se reportan ya traen técnico)
function actividadesDeTecnico(data, tecnicoId) {
  const pre = (data.ordenes || [])
    .filter((o) => o.tecnicoId === tecnicoId)
    .map((o) => ({ ...o, tipo: "preventivo" }));
  const cor = (data.solicitudes || [])
    .filter((s) => s.tecnicoId === tecnicoId)
    .map((s) => ({ ...s, tipo: "correctivo", tarea: s.descripcion }));
  const rank = { en_proceso: 0, programada: 1, pendiente: 2, completada: 3 };
  return [...pre, ...cor].sort(
    (a, b) => (rank[a.estado] ?? 9) - (rank[b.estado] ?? 9) || (a.fechaProgramada || "").localeCompare(b.fechaProgramada || "")
  );
}

/* ============================================================================
   5. PERSISTENCIA
   ========================================================================= */

/* Registro único compartido: todos leen/escriben la misma base y se relee
   cada SYNC_MS para propagar cambios. Último en escribir gana. */
const SYNC_MS = 4000;
/* Tras guardar, se ignoran las lecturas remotas durante este lapso: da tiempo
   a que el almacenamiento refleje el cambio antes de volver a confiar en él. */
const GRACIA_SYNC_MS = 5000;

/* Repara datos guardados por versiones anteriores para que la app nunca
   arranque con un esquema incompleto (roles viejos, colecciones faltantes). */
const ROLES_LEGADO = { supervisor_cliente: "cliente", supervisor: "admin", general: "admin" };

function normalizeData(raw) {
  const base = seedData();
  if (!raw || typeof raw !== "object") return base;
  const d = { ...raw };

  // Movimientos de bodega nuevos que aún no se confirman en la base (nunca vienen de ella)
  d.stockMovPend = Array.isArray(d.stockMovPend) ? d.stockMovPend : [];
  d.sedes = Array.isArray(d.sedes) ? d.sedes : base.sedes;
  d.sedes = d.sedes.map((s) => ({
    ...s,
    fases: (s.fases || []).map((f) => ({ ...f, activos: f.activos || [] })),
    estudiantes: Number(s.estudiantes) || 0,
    presupuestoPreventivo: Number(s.presupuestoPreventivo) || PRESUPUESTO_MENSUAL_SEDE,
    feeServicio: Number(s.feeServicio) || 0,
    constructor: s.constructor || "",
  }));

  d.usuarios = (Array.isArray(d.usuarios) ? d.usuarios : base.usuarios).map((u) => {
    const rol = ROLES_LEGADO[u.rol] || u.rol;
    return { ...u, rol: ROLES[rol] ? rol : "solicitante", sedeIds: u.sedeIds || [] };
  });
  if (!d.usuarios.some((u) => u.rol === "admin")) d.usuarios = [...base.usuarios.filter((u) => u.rol === "admin"), ...d.usuarios];

  const arr = (v) => (Array.isArray(v) ? v : []);
  d.planes = arr(d.planes).map((p) => ({
    ...p,
    aplicaciones: arr(p.aplicaciones),
    // Migración: los planes viejos guardaban el procedimiento como texto plano
    procedimientoPasos: arr(p.procedimientoPasos).length
      ? arr(p.procedimientoPasos).map((x) => ({ ...x, tipo: TIPOS_PASO[x.tipo] ? x.tipo : "texto", unidad: x.unidad || "" }))
      : pasosDesdeTexto(p.procedimiento),
  }));
  d.ordenes = arr(d.ordenes).map((o) => {
    const plan = d.planes.find((p) => p.id === o.planId);
    return {
      ...o,
      materiales: arr(o.materiales), materialesEstado: o.materialesEstado || "", consumos: arr(o.consumos),
      duracionValor: o.duracionValor ?? plan?.duracionValor ?? 0,
      duracionUnidad: o.duracionUnidad || plan?.duracionUnidad || "minutos",
      // Si la orden es anterior a los pasos estructurados, toma los del plan
      checklist: arr(o.checklist).length
        ? arr(o.checklist)
        : checklistDesdePasos(plan?.procedimientoPasos || pasosDesdeTexto(o.procedimiento)),
      reprogramaciones: arr(o.reprogramaciones),
      log: arr(o.log),
    };
  });
  d.solicitudes = arr(d.solicitudes).map((x) => ({
    ...x, materiales: arr(x.materiales), materialesEstado: x.materialesEstado || "",
    calificacion: Number(x.calificacion) || 0,
    horaCompletada: x.horaCompletada || "",
    fotoSolicitante: x.fotoSolicitante || "",
    consumos: arr(x.consumos),
    reprogramaciones: arr(x.reprogramaciones),
    log: arr(x.log),
  }));
  d.servicios = arr(d.servicios).map((x) => ({
    ...x,
    detalle: x.detalle || "",
    tipoProveedor: x.tipoProveedor || "",
    proveedor: x.proveedor || "",
    presupuesto: Number(x.presupuesto) || 0,
    // Valor con el que el cliente aprobó; si no hay, se asume el solicitado
    presupuestoAprobado: x.presupuestoAprobado == null || x.presupuestoAprobado === ""
      ? null : Number(x.presupuestoAprobado),
    foto: x.foto || "",
    observaciones: x.observaciones || "",
    resolucion: x.resolucion || "",
    motivoRechazo: x.motivoRechazo || "",
    reprogramaciones: arr(x.reprogramaciones),
    log: arr(x.log),
    estado: x.estado || "por_aprobar",
  }));
  d.stock = arr(d.stock).map((x) => ({
    ...x, cantidad: Number(x.cantidad) || 0,
    costoUnitario: Number(x.costoUnitario) || 0, minimo: Number(x.minimo) || 0,
  }));
  d.categorias = arr(d.categorias).length ? d.categorias : CATEGORIAS_BASE;
  // Tarifario de servicios (data.catalogo_servicios): se guarda completo en cada escritura
  d.catalogoServicios = arr(d.catalogoServicios).filter((c) => c && c.id);
  // Resúmenes de gestión generados a demanda, uno por mes (clave "YYYY-MM")
  d.resumenesMes = (raw.resumenesMes && typeof raw.resumenesMes === "object") ? raw.resumenesMes : {};

  d.otCounter = Number(d.otCounter) || d.ordenes.length + 1;
  d.solCounter = Number(d.solCounter) || d.solicitudes.length + 1;
  d.srvCounter = Number(d.srvCounter) || d.servicios.length + 1;
  return d;
}

function isEmptyState(raw) {
  if (!raw || typeof raw !== "object") return true;
  const sedes = raw.sedes;
  const usuarios = raw.usuarios;
  return (
    !(Array.isArray(sedes) && sedes.length) &&
    !(Array.isArray(usuarios) && usuarios.length)
  );
}

/* Compara dos listas por id y devuelve solo lo que se insertó o cambió.
   Ya NO deduce borrados: antes, todo lo que estaba en la base pero no en la
   pantalla se daba por eliminado. Si la pantalla quedaba desactualizada (una
   consulta que llegaba tarde), se borraban registros que nadie eliminó —
   así se perdieron solicitudes recién creadas. */
function diffPorId(anterior, actual) {
  const antMap = new Map((anterior || []).map((x) => [x.id, x]));
  const upsert = [];
  for (const item of actual || []) {
    const prev = antMap.get(item.id);
    if (!prev || JSON.stringify(prev) !== JSON.stringify(item)) upsert.push(item);
  }
  return { upsert };
}

/* Registro de lo que el usuario eliminó a propósito, con el botón de eliminar
   o el reinicio. Es lo ÚNICO que se borra de la base: si algo falta en la
   pantalla por cualquier otra razón, se ignora. Se vacía cuando el borrado
   queda confirmado en la base; si el guardado falla, se reintenta. */
/* Enlace de un aviso push: /?sol=<id>. Tras iniciar sesión, supervisor y técnico caen en Actividades con esa solicitud abierta. */
let SOL_DE_AVISO = (() => { try { return new URLSearchParams(window.location.search).get("sol") || ""; } catch { return ""; } })();
const BORRADOS = { ordenes: new Set(), solicitudes: new Set(), servicios: new Set() };
const marcarBorrado = (coleccion, ids) => {
  [].concat(ids).filter(Boolean).forEach((id) => BORRADOS[coleccion].add(id));
};
// Si un registro vuelve a su colección (p. ej. un servicio devuelto a solicitud), deja de estar borrado
const desmarcarBorrado = (coleccion, id) => { BORRADOS[coleccion].delete(id); };

function useSystemData() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [ultimaSync, setUltimaSync] = useState(null);
  const [syncError, setSyncError] = useState(null);

  const dataRef = useRef(null);
  const servidorRef = useRef(null); // último estado confirmado como guardado en la base — base para el diff
  const snapshotRef = useRef(null); // JSON que este cliente considera vigente
  const escribiendoRef = useRef(false); // evita que el polling pise una escritura
  const flushTimerRef = useRef(null);
  const flushWaitersRef = useRef([]);
  const writeChainRef = useRef(Promise.resolve());
  const ultimoEscritoRef = useRef(0);

  const applyLocal = (next) => {
    const normalized = normalizeData(next);
    dataRef.current = normalized;
    snapshotRef.current = JSON.stringify(normalized);
    setData(normalized);
    return normalized;
  };

  /* Arma el payload de escritura selectiva: las colecciones chicas van
     completas (barato, siempre acotado), y ordenes/solicitudes/servicios
     van como upsert/delete comparando contra lo último confirmado en la
     base (servidorRef) — nunca el historial completo. */
  const construirPayloadDiff = (toSave) => {
    const base = servidorRef.current || {};
    const dOrd = diffPorId(base.ordenes, toSave.ordenes);
    const dSol = diffPorId(base.solicitudes, toSave.solicitudes);
    const dSrv = diffPorId(base.servicios, toSave.servicios);
    // Solo se borra lo que el usuario eliminó a propósito (ver BORRADOS)
    const enviados = {
      ordenes: [...BORRADOS.ordenes],
      solicitudes: [...BORRADOS.solicitudes],
      servicios: [...BORRADOS.servicios],
    };
    const payload = {
      ...toSave,
      ordenesUpsert: dOrd.upsert, ordenesDelete: enviados.ordenes,
      solicitudesUpsert: dSol.upsert, solicitudesDelete: enviados.solicitudes,
      serviciosUpsert: dSrv.upsert, serviciosDelete: enviados.servicios,
    };
    delete payload.ordenes;
    delete payload.solicitudes;
    delete payload.servicios;
    // Bodega: los movimientos nuevos viajan aparte, solo agregados (la tabla de movimientos nunca se reescribe)
    payload.stockMovUpsert = toSave.stockMovPend || [];
    delete payload.stockMovPend;
    return { payload, enviados };
  };

  // Borrados ya confirmados en la base: salen del registro
  const confirmarBorrados = (enviados) => {
    Object.entries(enviados).forEach(([col, ids]) => ids.forEach((id) => BORRADOS[col].delete(id)));
  };

  const flushToDb = useCallback(async () => {
    const toSave = dataRef.current;
    if (!toSave) return false;
    escribiendoRef.current = true;
    try {
      const envio = construirPayloadDiff(toSave);
      const saved = normalizeData(await saveAppStateV2(envio.payload));
      confirmarBorrados(envio.enviados);
      servidorRef.current = saved;
      /* ¿Se editó algo MIENTRAS se guardaba? Se compara la referencia del
         objeto, no su texto: normalizeData reordena claves y rellena campos,
         así que el texto casi nunca coincide aunque los datos sean iguales.
         Comparando texto se disparaba un segundo guardado innecesario cuyo
         diff ya se calculaba contra el estado recién guardado — y lo recién
         creado se perdía. */
      if (dataRef.current === toSave) {
        dataRef.current = saved;
        snapshotRef.current = JSON.stringify(saved);
        setData(saved);
      } else {
        // Sí hubo cambios nuevos: se reenvían, ahora sí con diff contra "saved"
        const toSave2 = dataRef.current;
        const envio2 = construirPayloadDiff(toSave2);
        const again = normalizeData(await saveAppStateV2(envio2.payload));
        confirmarBorrados(envio2.enviados);
        servidorRef.current = again;
        dataRef.current = again;
        snapshotRef.current = JSON.stringify(again);
        setData(again);
      }
      ultimoEscritoRef.current = Date.now();
      setUltimaSync(new Date());
      setSyncError(null);
      return true;
    } catch (e) {
      console.error("No se pudo guardar en PostgREST", e);
      /* Si falló, no se sabe qué alcanzó a quedar en la base. Se descarta la
         referencia del servidor para que el próximo intento reenvíe todo lo
         local completo, en vez de un diff calculado contra un estado que
         quizá nunca se guardó (eso perdería lo recién creado). */
      servidorRef.current = null;
      setSyncError(
        "No se pudo guardar en la base. Arranca PostgREST en el puerto 3000.",
      );
      return false;
    } finally {
      escribiendoRef.current = false;
    }
  }, []);

  // Carga inicial desde tablas (RPC get_app_state / put_app_state)
  useEffect(() => {
    (async () => {
      try {
        const populated = await hasAppData();
        const cargado = populated ? await loadAppState() : await saveAppState(normalizeData(seedData()));
        const normalizado = applyLocal(cargado);
        servidorRef.current = normalizado;
        setUltimaSync(new Date());
        setSyncError(null);
      } catch (e) {
        console.error("No se pudo cargar desde PostgREST", e);
        setSyncError(
          "Sin conexión a PostgREST (puerto 3000). Los cambios no se guardarán en la base.",
        );
        applyLocal(seedData());
      } finally {
        setLoading(false);
      }
    })();
  }, []);

  // Relectura periódica: trae cambios de otros usuarios
  useEffect(() => {
    const id = setInterval(async () => {
      if (escribiendoRef.current || document.hidden) return;
      if (flushWaitersRef.current.length) return;
      if (Date.now() - (ultimoEscritoRef.current || 0) < GRACIA_SYNC_MS) return;
      // Marca del último guardado al salir la consulta, para detectar si
      // hubo otro mientras la respuesta viajaba
      const marca = ultimoEscritoRef.current;
      try {
        const remote = normalizeData(await loadAppState());
        /* Si mientras la consulta viajaba hubo un guardado, esta foto se tomó
           ANTES de él y ya está vieja: se descarta. Aceptarla hacía desaparecer
           de la pantalla lo recién creado (y, antes de BORRADOS, lo borraba). */
        if (escribiendoRef.current || ultimoEscritoRef.current !== marca) return;
        if (isEmptyState(remote)) return;
        servidorRef.current = remote;
        const json = JSON.stringify(remote);
        if (json !== snapshotRef.current) {
          dataRef.current = remote;
          snapshotRef.current = json;
          setData(remote);
        }
        setUltimaSync(new Date());
        setSyncError(null);
      } catch (_) {
        /* sin conexión: se reintenta al siguiente ciclo */
      }
    }, SYNC_MS);
    return () => clearInterval(id);
  }, []);

  // updater: objeto completo O función (prev) => next  — preferir función
  /* Todo guardado sale de inmediato: si el usuario presionó guardar, el envío
     no debe quedar esperando en un temporizador — en esa ventana puede cerrar
     la pantalla o perder señal y el cambio se pierde en silencio. Las
     escrituras se encolan (writeChainRef) para que dos guardados seguidos no
     se pisen entre sí. */
  const persist = useCallback(
    (nextOrFn) => {
      const prev = dataRef.current;
      if (!prev) return Promise.resolve(false);
      applyLocal(typeof nextOrFn === "function" ? nextOrFn(prev) : nextOrFn);
      escribiendoRef.current = true;
      ultimoEscritoRef.current = Date.now();
      clearTimeout(flushTimerRef.current);
      const pendientes = flushWaitersRef.current;
      flushWaitersRef.current = [];
      const p = writeChainRef.current
        .then(async () => {
          const ok = await flushToDb();
          pendientes.forEach((w) => w(ok));
          return ok;
        })
        .catch(() => {
          pendientes.forEach((w) => w(false));
          return false;
        });
      writeChainRef.current = p;
      return p;
    },
    [flushToDb],
  );

  // persistYa se mantiene como alias: ahora persist ya es inmediato
  const persistYa = persist;


  /* Si el usuario cambia de pestaña, bloquea el celular o cierra la app con
     un guardado aún en espera, se envía de inmediato en vez de perderlo. */
  useEffect(() => {
    const flushYa = () => {
      if (!flushWaitersRef.current.length) return;
      clearTimeout(flushTimerRef.current);
      const waiters = flushWaitersRef.current;
      flushWaitersRef.current = [];
      writeChainRef.current = writeChainRef.current
        .then(async () => { const ok = await flushToDb(); waiters.forEach((w) => w(ok)); })
        .catch(() => { waiters.forEach((w) => w(false)); });
    };
    const alOcultar = () => { if (document.hidden) flushYa(); };
    document.addEventListener("visibilitychange", alOcultar);
    window.addEventListener("pagehide", flushYa);
    return () => {
      document.removeEventListener("visibilitychange", alOcultar);
      window.removeEventListener("pagehide", flushYa);
    };
  }, [flushToDb]);

  return { data, persist, persistYa, loading, ultimaSync, syncError };
}

// Acciones de dominio agrupadas: un solo lugar donde se muta el estado
/* Arma el servicio a partir de una solicitud. El servicio guarda su fecha
   programada en "fecha", así que la fecha y hora del reporte pasan a
   fechaReporte/horaReporte. */
function solicitudAServicio(sol, { detalle = "", log = null, pasadaPor = "", pasadaEn = "" } = {}) {
  return {
    ...sol,
    // El título lo pone el supervisor; la descripción de la solicitud queda
    // como "Detalle de novedad" (heredado) y el técnico aporta el detalle.
    trabajo: "",
    detalle,
    fechaReporte: sol.fecha || "", horaReporte: sol.hora || "",
    fecha: "", fechaProgramada: "", horaCompletada: "", fechaCompletada: "",
    // "foto" queda como la imagen de la solicitud; la evidencia del técnico sigue en "fotos"
    foto: sol.fotoSolicitante || "",
    fotos: fotosDe(sol),
    tipoProveedor: "", proveedor: "", presupuesto: 0, presupuestoAprobado: null,
    motivoRechazo: "", resolucion: sol.resolucion || "",
    estado: "por_definir",
    createdAt: sol.fecha || fmtDate(new Date()),
    desdeSolicitud: true, pasadaPor, pasadaEn,
    // Lo que tenía como solicitud, para poder devolverla tal cual si fue un error
    previo: { estado: sol.estado || "pendiente", fechaProgramada: sol.fechaProgramada || "", tecnicoId: sol.tecnicoId || "" },
    log: log ? [...(sol.log || []), log] : (sol.log || []),
  };
}

/* Servicio devuelto a solicitud (se pasó por error): recupera el estado,
   la fecha programada y el técnico que tenía; si no se conocen, queda Sin
   programar. El detalle escrito al pasarla se conserva en observaciones. */
const CAMPOS_SOLO_SERVICIO = ["trabajo", "detalle", "tipoProveedor", "proveedor", "presupuesto", "presupuestoAprobado",
  "motivoRechazo", "desdeSolicitud", "pasadaPor", "pasadaEn", "fechaReporte", "horaReporte", "createdAt", "previo", "decididoEn", "enEspera"];
function servicioASolicitud(srv, log, linea = "") {
  const resto = { ...srv };
  CAMPOS_SOLO_SERVICIO.forEach((k) => delete resto[k]);
  const prev = srv.previo || {};
  const conFecha = ESTADOS_ABIERTOS.includes(prev.estado) && prev.fechaProgramada;
  return {
    ...resto,
    fecha: srv.fechaReporte || srv.createdAt || "", hora: srv.horaReporte || "",
    estado: conFecha ? prev.estado : "pendiente",
    fechaProgramada: conFecha ? prev.fechaProgramada : "",
    tecnicoId: prev.tecnicoId || srv.tecnicoId || "",
    fechaCompletada: "", horaCompletada: "",
    foto: fotosDe({ ...srv, tipo: "servicio" })[0] || "",
    ...patchFotosSolicitud(fotosSolicitudDe(srv)),
    observaciones: conRegistro(srv.observaciones, [linea]),
    log: [...(srv.log || []), log],
  };
}

/* Título visible del servicio: el "Trabajo a realizar" que define el
   supervisor o, mientras no lo haya, la novedad que trae la solicitud. */
function tituloServicio(s) {
  return s.trabajo || s.descripcion || "Servicio por definir";
}

/* Descripción heredada de la solicitud que originó el servicio. */
function novedadServicio(s) {
  return s.desdeSolicitud || s.origenId ? (s.descripcion || "") : "";
}

function useAcciones(data, persist, usuario) {
  return useMemo(() => ({
    // Quién ejecuta la acción, para firmar los registros de la bitácora
    usuario,
    updateOrden: (id, patch) =>
      persist((data) => ({ ...data, ordenes: data.ordenes.map((o) => (o.id === id ? { ...o, ...patch } : o)) })),
    updateSolicitud: (id, patch) =>
      persist((data) => ({ ...data, solicitudes: data.solicitudes.map((s) => (s.id === id ? { ...s, ...patch } : s)) })),
    // Consumir stock: descuenta bodega y registra el consumo en la actividad
    consumirStock: (item, art, cantidad) => {
      const consumo = {
        id: uid("con"), stockId: art.id, nombre: art.nombre, unidad: art.unidad,
        cantidad, costoUnitario: art.costoUnitario, fecha: fmtDate(new Date()),
      };
      const stock = data.stock.map((x) => (x.id === art.id ? { ...x, cantidad: Math.max(0, x.cantidad - cantidad) } : x));
      const mov = nuevoMovStock({ id: `mov:con:${consumo.id}`, reg: art, tipo: "consumo", delta: -cantidad, antes: Number(art.cantidad) || 0, despues: Math.max(0, (Number(art.cantidad) || 0) - cantidad), orden: item, usuario, detalle: `Consumo · ${item.codigo || "orden"}` });
      const stockMovPend = [...(data.stockMovPend || []), mov];
      const conConsumo = (a) => ({ ...a, consumos: [...(a.consumos || []), consumo] });
      // Los tres tipos pueden consumir bodega; cada uno vive en su colección
      if (item.tipo === "preventivo") {
        return persist({ ...data, stock, stockMovPend, ordenes: data.ordenes.map((o) => (o.id === item.id ? conConsumo(o) : o)) });
      }
      if (item.tipo === "servicio") {
        return persist({ ...data, stock, stockMovPend, servicios: data.servicios.map((x) => (x.id === item.id ? conConsumo(x) : x)) });
      }
      return persist({ ...data, stock, stockMovPend, solicitudes: data.solicitudes.map((x) => (x.id === item.id ? conConsumo(x) : x)) });
    },
    /* Cambia la cantidad de un material que ya se descontó de bodega (avance o espera): se ajustan la existencia,
       el consumo de la orden y el pedido. No se hace en una orden finalizada. */
    cambiarCantidadUsada: (item, nec, nueva, consumoId) => {
      const dif = nueva - (Number(nec.cantidad) || 0);
      if (!dif || nueva <= 0) return;
      const col = item.tipo === "preventivo" ? "ordenes" : item.tipo === "servicio" ? "servicios" : "solicitudes";
      const idMov = uid("mov");
      return persist((d) => conMovStock({
        ...d,
        stock: (d.stock || []).map((x) => (x.id === nec.stockId ? { ...x, cantidad: Math.max(0, Number(x.cantidad) - dif) } : x)),
        [col]: (d[col] || []).map((o) => (o.id !== item.id ? o : {
          ...o,
          necesidades: (o.necesidades || []).map((n) => (n.id === nec.id ? { ...n, cantidad: nueva } : n)),
          consumos: (o.consumos || []).map((c) => (c.id === consumoId ? { ...c, cantidad: nueva } : c)),
        })),
      }, (() => {
        const reg = (d.stock || []).find((x) => x.id === nec.stockId);
        const antes = Number(reg?.cantidad) || 0;
        return reg ? [nuevoMovStock({ id: idMov, reg, tipo: dif > 0 ? "consumo" : "devolucion", delta: -dif, antes, despues: Math.max(0, antes - dif), orden: item, usuario, detalle: `Ajuste de cantidad en ${item.codigo || "la orden"}` })] : [];
      })()));
    },
    /* Devolver a bodega lo cargado por error. El pedido del que salió ese consumo queda quitado de la orden,
       para que no se vuelva a descontar al finalizar. */
    devolverStock: (item, consumo) => {
      const col = item.tipo === "preventivo" ? "ordenes" : item.tipo === "servicio" ? "servicios" : "solicitudes";
      const ahora = new Date();
      return persist((d) => {
        const orden = (d[col] || []).find((o) => o.id === item.id);
        const c = (orden?.consumos || []).find((x) => x.id === consumo.id);
        if (!c) return d;   // ya se había devuelto
        const nec = (orden.necesidades || []).find((n) => consumoDeNecesidad(orden, n)?.id === c.id);
        const reg = (d.stock || []).find((x) => x.id === c.stockId);
        const antes = Number(reg?.cantidad) || 0;
        return conMovStock({
          ...d,
          stock: (d.stock || []).map((x) => (x.id === c.stockId ? { ...x, cantidad: antes + c.cantidad } : x)),
          [col]: d[col].map((o) => (o.id !== item.id ? o : {
            ...o,
            consumos: o.consumos.filter((x) => x.id !== c.id),
            ...(nec ? { necesidades: o.necesidades.map((n) => (n.id !== nec.id ? n : {
              ...n, consumido: false, noRequerido: true, ...(n.estado === "usado" ? { estado: "cancelado" } : {}),
              fechaEstado: fmtDate(ahora), horaEstado: fmtHora(ahora), actualizadoPor: usuario?.id || "",
            })) } : {}),
          })),
        }, reg ? [nuevoMovStock({ id: `mov:dev:${c.id}`, reg, tipo: "devolucion", delta: c.cantidad, antes, despues: antes + c.cantidad, orden: item, usuario, detalle: `Devuelto desde ${item.codigo || "una orden"}` })] : []);
      });
    },
    /* Eliminar una actividad por completo. Pensado para depurar durante las
       pruebas: en operación normal las órdenes se cierran, no se borran. */
    eliminarActividad: (item) => {
      // Se registra como borrado a propósito: es lo único que la base elimina
      if (item.tipo === "preventivo") {
        marcarBorrado("ordenes", item.id);
        return persist((d) => ({ ...d, ordenes: d.ordenes.filter((o) => o.id !== item.id) }));
      }
      if (item.tipo === "servicio") {
        marcarBorrado("servicios", item.id);
        return persist((d) => ({ ...d, servicios: d.servicios.filter((x) => x.id !== item.id) }));
      }
      marcarBorrado("solicitudes", item.id);
      return persist((d) => ({ ...d, solicitudes: d.solicitudes.filter((x) => x.id !== item.id) }));
    },
    /* --- Pasar una solicitud a servicio -------------------------------
       La solicitud deja de ser correctivo y pasa a ser un servicio: es el
       MISMO registro (conserva su id, su número SOL, foto, solicitante,
       consumos e historial), movido a la colección de servicios. Se le
       quita la fecha programada, así que sale del calendario hasta que el
       supervisor lo programe tras la aprobación del cliente. Lo pueden
       hacer el técnico y el supervisor. */
    devolverASolicitud: (srv) => {
      const log = {
        id: uid("log"), titulo: "Devuelta a solicitud",
        detalle: `${ESTADOS[srv.estado]?.label || srv.estado} → ${ESTADOS[srv.previo?.estado]?.label || "Sin Programar"} (pasada a servicio por error)`,
        usuarioId: usuario?.id || "", sello: `${fmtDate(new Date())} · ${fmtHora(new Date())}`,
      };
      marcarBorrado("servicios", srv.id);
      desmarcarBorrado("solicitudes", srv.id);
      return persist((d) => {
        const x = (d.servicios || []).find((s) => s.id === srv.id);
        if (!x) return d;
        return {
          ...d,
          servicios: d.servicios.filter((s) => s.id !== srv.id),
          solicitudes: [servicioASolicitud(x, log, lineaRegistro(usuario?.nombre,
            `Devuelta a solicitud (se pasó a servicio por error)${x.detalle ? `. Detalle que tenía: ${x.detalle}` : ""}`)),
            ...d.solicitudes.filter((s) => s.id !== srv.id)],
        };
      });
    },
    pasarAServicio: (item, detalle) => {
      const sello = `${fmtDate(new Date())} · ${fmtHora(new Date())}`;
      const log = {
        id: uid("log"), titulo: "Pasada a servicio",
        detalle: `${ESTADOS[item.estado]?.label || item.estado} → Por definir`,
        usuarioId: usuario?.id || "", sello,
      };
      marcarBorrado("solicitudes", item.id);
      desmarcarBorrado("servicios", item.id);
      return persist((d) => {
        const sol = d.solicitudes.find((x) => x.id === item.id);
        if (!sol) return d;
        return {
          ...d,
          solicitudes: d.solicitudes.filter((x) => x.id !== item.id),
          servicios: [{
            ...solicitudAServicio(sol, { detalle, log, pasadaPor: usuario?.id || "", pasadaEn: sello }),
            observaciones: conRegistro(sol.observaciones, [lineaRegistro(usuario?.nombre, `Pasa a servicio: ${detalle}`, "servicio")]),
          }, ...(d.servicios || [])],
        };
      });
    },
    agregarCatalogoServicio: (c) =>
      persist((d) => ({ ...d, catalogoServicios: [...(d.catalogoServicios || []), c] })),
    updateActividad: (item, patch, opciones = {}) => {
      /* Cada guardado deja rastro: se comparan los campos seguidos y se anexan
         al log de la actividad. No se muestra: en pantalla está la bitácora. */
      // Las correcciones administrativas no se registran: son ajustes de
      // captura durante las pruebas, no movimientos reales de la orden
      const movimientos = opciones.sinRegistro ? [] : diffCambios(item, patch, data.usuarios);
      // Cuándo ocurrió de verdad lo que se registra (por defecto, ahora)
      const momento = opciones.comentario?.momento || opciones.momento || null;
      const sello = momento?.fecha ? `${momento.fecha} · ${momento.hora || "00:00"}` : `${fmtDate(new Date())} · ${fmtHora(new Date())}`;
      const nuevoLog = movimientos.length
        ? [...(item.log || []), ...movimientos.map((m) => ({
            id: uid("log"), titulo: m.campo, detalle: `${m.antes} → ${m.despues}`,
            usuarioId: usuario?.id || "", sello,
            ...(momento?.fecha ? { registradoEn: `${fmtDate(new Date())} · ${fmtHora(new Date())}` } : {}),
          }))]
        : null;
      const conLog = nuevoLog ? { ...patch, log: nuevoLog } : patch;
      /* Registro de la orden: los mismos movimientos y el comentario, si lo
         hay, se anexan al final de observaciones. Se arma sobre el registro
         más reciente de la orden, no sobre la copia que tenía la pantalla. */
      const autor = usuario?.nombre || "Sistema";
      const coment = opciones.comentario;
      /* Si el cambio de estado viene con su anotación (Iniciar, Avance, En
         espera…), la anotación ya lo explica: la línea "Estado: A → B" queda
         solo en el log de la orden para no repetir en la bitácora. */
      const explicaEstado = (coment?.texto || "").trim() && coment?.etiqueta;
      const lineas = [
        ...movimientos.filter((m) => !(explicaEstado && m.campo === CAMPOS_SEGUIDOS.estado))
          .map((m) => lineaRegistro(autor, `${m.campo}: ${m.antes} → ${m.despues}`, undefined, momento)),
        ...((coment?.texto || "").trim() ? [lineaRegistro(autor, coment.texto, coment.etiqueta, momento, coment.minutos)] : []),
      ];
      /* Los materiales no se anotan uno por uno: al cerrar la orden queda una sola línea con todo lo usado. */
      const lineaMateriales = (x, nuevos) => {
        if (patch.estado !== "completada" || item.estado === "completada") return [];
        const usados = new Map();
        [...(x.consumos || []), ...nuevos].forEach((c) => {
          const k = `${c.stockId}|${c.nombre}`;
          const u = usados.get(k) || { ...c, cantidad: 0 };
          usados.set(k, { ...u, cantidad: Math.round((u.cantidad + (Number(c.cantidad) || 0)) * 1000) / 1000 });
        });
        return usados.size ? [lineaRegistro(autor, [...usados.values()].map(textoNecesidad).join("; "), "consumo", momento)] : [];
      };
      /* Pedidos de material: se suman (o actualizan) sobre la lista más
         reciente de la orden, igual que el registro. */
      const conNecesidades = (x) => {
        let nec = x.necesidades || [];
        if (opciones.necesidades?.length) nec = [...nec, ...opciones.necesidades];
        if (opciones.mapNecesidades) nec = nec.map(opciones.mapNecesidades);
        return opciones.necesidades?.length || opciones.mapNecesidades ? { necesidades: nec } : {};
      };
      /* Consumo de bodega en el mismo guardado (al finalizar): descuenta
         existencias y anota el consumo en la orden de una sola vez. */
      const consumos = (opciones.consumos || []).map((c) => ({
        id: uid("con"), stockId: c.art.id, nombre: c.art.nombre, unidad: c.art.unidad,
        cantidad: c.cantidad, costoUnitario: c.art.costoUnitario, fecha: fmtDate(new Date()), ...(c.necId ? { necId: c.necId } : {}),
      }));
      const aplicar = (x, p) => {
        const todas = [...lineas, ...lineaMateriales(x, consumos)];
        return {
          ...x, ...p, ...conNecesidades(x),
          ...(consumos.length ? { consumos: [...(x.consumos || []), ...consumos] } : {}),
          ...(todas.length ? { observaciones: conRegistro(p.observaciones ?? x.observaciones, todas) } : {}),
        };
      };
      /* Reparación paliativa: se crea la orden correctiva para la solución
         definitiva, enlazada a la original, en el mismo guardado (el número
         se toma del contador vigente para no repetir códigos). */
      const derivar = (r) => {
        if (!opciones.derivar) return r;
        const n = siguienteNumero(r, "SOL");
        const codigo = codigoDe("SOL", n);
        const ahora = new Date();
        const pendiente = opciones.derivar.pendiente;
        const nueva = {
          id: uid("sol"), codigo,
          sedeId: item.sedeId, faseId: item.faseId || "", activoId: item.activoId || "",
          descripcion: pendiente, criticidad: item.criticidad || "",
          solicitanteId: usuario?.id || "", fecha: fmtDate(ahora), hora: fmtHora(ahora),
          estado: "pendiente", tecnicoId: item.tecnicoId || "",
          fechaProgramada: "", fechaCompletada: "",
          observaciones: lineaRegistro(autor, `Continuación de ${item.codigo}, cerrada con reparación paliativa`, "paliativa"),
          foto: "", fotoSolicitante: "", resolucion: "",
          materiales: [], materialesEstado: "", consumos: [], reprogramaciones: [],
          calificacion: 0, comentarioCalif: "",
          origenId: item.id, origenCodigo: item.codigo || "",
        };
        const col = item.tipo === "preventivo" ? "ordenes" : item.tipo === "servicio" ? "servicios" : "solicitudes";
        const linea = lineaRegistro(autor, `Solución definitiva pendiente en ${codigo}`, "paliativa");
        const conEnlace = (r[col] || []).map((x) => (x.id === item.id
          ? { ...x, derivadaId: nueva.id, derivadaCodigo: codigo, observaciones: conRegistro(x.observaciones, [linea]) } : x));
        const base = { ...r, [col]: conEnlace };
        return { ...base, solicitudes: [nueva, ...(base.solicitudes || [])], solCounter: n + 1 };
      };
      /* Requiere servicio: se crea una orden de servicio nueva (SRV) enlazada
         al correctivo, que se queda en espera o cerrado como paliativo. */
      const conServicio = (r) => {
        if (!opciones.servicio) return r;
        const n = siguienteNumero(r, "SRV");
        const codigo = codigoDe("SRV", n);
        const ahora = new Date();
        const { detalle } = opciones.servicio;
        const nuevo = {
          id: uid("srv"), codigo,
          sedeId: item.sedeId, faseId: item.faseId || "", activoId: item.activoId || "",
          descripcion: item.descripcion || item.tarea || "", criticidad: item.criticidad || "",
          solicitanteId: item.solicitanteId || "", tecnicoId: item.tecnicoId || "",
          trabajo: "", detalle,
          fechaReporte: fmtDate(ahora), horaReporte: fmtHora(ahora), createdAt: fmtDate(ahora),
          fecha: "", fechaCompletada: "", horaCompletada: "",
          tipoProveedor: "", proveedor: "", presupuesto: 0, presupuestoAprobado: null,
          motivoRechazo: "", resolucion: "", estado: "por_definir",
          observaciones: lineaRegistro(autor, `Creado desde ${item.codigo}: ${detalle}`, "servicio"),
          foto: "", fotos: [], consumos: [], reprogramaciones: [], log: [],
          origenId: item.id, origenCodigo: item.codigo || "",
        };
        const conEnlace = (r.solicitudes || []).map((x) => (x.id === item.id ? { ...x, servicioId: nuevo.id, servicioCodigo: codigo } : x));
        return { ...r, solicitudes: conEnlace, servicios: [nuevo, ...(r.servicios || [])], srvCounter: n + 1 };
      };
      /* Servicio finalizado: el correctivo que lo esperaba se cierra solo. */
      const cierraOrigen = (r) => {
        if (item.tipo !== "servicio" || patch.estado !== "completada" || item.estado === "completada") return r;
        const srv = (r.servicios || []).find((x) => x.id === item.id);
        if (!srv?.origenId) return r;
        const ahora = new Date();
        return { ...r, solicitudes: (r.solicitudes || []).map((x) => {
          if (x.id !== srv.origenId) return x;
          if (x.estado === "completada") {
            return { ...x, observaciones: conRegistro(x.observaciones, [lineaRegistro(autor, `Solución definitiva ejecutada con el servicio ${srv.codigo}`, "servicio")]) };
          }
          const sello = selloCierre(x, usuario?.id);
          return {
            ...x, ...sello, estado: "completada", motivoEspera: "",
            resolucion: `Resuelto con el servicio ${srv.codigo}${srv.resolucion ? `: ${srv.resolucion}` : ""}`,
            observaciones: conRegistro(x.observaciones, [lineaRegistro(autor, `Resuelto con el servicio ${srv.codigo} (cierre automático)`, "finalizada")]),
            log: [...(x.log || []), { id: uid("log"), titulo: "Estado", detalle: `${ESTADOS[x.estado]?.label || x.estado} → Completada (servicio ${srv.codigo})`, usuarioId: usuario?.id || "", sello: `${fmtDate(ahora)} · ${fmtHora(ahora)}` }],
          };
        }) };
      };
      const rechazaOrigen = (r) => {
        if (item.tipo !== "servicio" || patch.estado !== "rechazada" || item.estado === "rechazada") return r;
        const srv = (r.servicios || []).find((x) => x.id === item.id);
        return srv ? rechazoEnOrigen(r, [srv], autor) : r;
      };
      const persistir = (fn) => persist((d) => {
        const r = rechazaOrigen(cierraOrigen(conServicio(derivar(fn(d)))));
        if (!consumos.length) return r;
        const resta = {};
        const saldo = new Map((r.stock || []).map((a) => [a.id, Number(a.cantidad) || 0]));
        const movs = [];
        consumos.forEach((c) => {
          resta[c.stockId] = (resta[c.stockId] || 0) + c.cantidad;
          const reg = (r.stock || []).find((a) => a.id === c.stockId);
          if (!reg) return;
          const antes = saldo.get(c.stockId), despues = Math.max(0, antes - c.cantidad);
          saldo.set(c.stockId, despues);
          movs.push(nuevoMovStock({ id: `mov:con:${c.id}`, reg, tipo: "consumo", delta: -c.cantidad, antes, despues, orden: item, usuario, detalle: `Consumo · ${item.codigo || "orden"}` }));
        });
        return conMovStock({ ...r, stock: (r.stock || []).map((a) => (resta[a.id] ? { ...a, cantidad: Math.max(0, a.cantidad - resta[a.id]) } : a)) }, movs);
      });

      if (item.tipo === "preventivo") {
        return persistir((data) => ({ ...data, ordenes: data.ordenes.map((o) => (o.id === item.id ? aplicar(o, conLog) : o)) }));
      }
      if (item.tipo === "servicio") {
        // El servicio guarda su fecha en "fecha"; la agenda la expone como fechaProgramada
        const p = { ...conLog };
        if (p.fechaProgramada !== undefined) { p.fecha = p.fechaProgramada; delete p.fechaProgramada; }
        return persistir((data) => ({ ...data, servicios: data.servicios.map((x) => (x.id === item.id ? aplicar(x, p) : x)) }));
      }
      return persistir((data) => ({ ...data, solicitudes: data.solicitudes.map((s) => (s.id === item.id ? aplicar(s, conLog) : s)) }));
    },
  }), [data, persist, usuario]);
}

/* ============================================================================
   6. COMPONENTES UI COMPARTIDOS
   ========================================================================= */

function Chip({ children, color = COLORS.charcoal, solid, className = "" }) {
  return (
    <span
      className={`inline-flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded whitespace-nowrap ${className}`}
      style={solid ? { background: color, color: "white" } : { background: `${color}18`, color }}
    >
      {children}
    </span>
  );
}

function EstadoChip({ estado, motivo }) {
  const e = ESTADOS[estado] || ESTADOS.pendiente;
  // En espera muestra por qué: "En espera · material"
  const sufijo = estado === "espera" && motivo ? ` · ${motivo}` : "";
  return (
    <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-[11px] font-semibold whitespace-nowrap"
      style={{ background: `${e.color}1A`, color: e.color }}>
      <span className="w-1.5 h-1.5 rounded-full" style={{ background: e.color }} />
      {e.label}{sufijo}
    </span>
  );
}

const TIPO_META = {
  preventivo: { label: "Preventivo", color: COLORS.orange },
  correctivo: { label: "Correctivo", color: COLORS.charcoal },
  servicio: { label: "Servicio", color: "#3B6EA5" },
};
const tipoMeta = (t) => TIPO_META[t] || TIPO_META.correctivo;

function TipoChip({ tipo }) {
  const m = tipoMeta(tipo);
  return <Chip solid color={m.color}>{m.label}</Chip>;
}

function Semaforo({ item, showLabel }) {
  const s = semaforoDe(item);
  return (
    <span className="inline-flex items-center gap-1.5 shrink-0" title={s.label}>
      <span className="w-2.5 h-2.5 rounded-full" style={{ background: s.color }} />
      {showLabel && <span className="text-[10px] font-semibold" style={{ color: s.color }}>{s.label}</span>}
    </span>
  );
}

/* Calificación de 1 a 5 estrellas. En modo lectura solo muestra el resultado. */
const CALIF_TEXTO = { 1: "Muy insatisfecho", 2: "Insatisfecho", 3: "Aceptable", 4: "Satisfecho", 5: "Muy satisfecho" };

function Estrellas({ valor = 0, onChange, size = 20, readOnly }) {
  const [hover, setHover] = useState(0);
  const activo = hover || valor;

  return (
    <div className="flex items-center gap-1" onMouseLeave={() => setHover(0)}>
      {[1, 2, 3, 4, 5].map((n) => (
        <button key={n} disabled={readOnly}
          onClick={() => onChange && onChange(n === valor ? 0 : n)}
          onMouseEnter={() => !readOnly && setHover(n)}
          className={readOnly ? "cursor-default" : "cursor-pointer"}
          title={readOnly ? undefined : CALIF_TEXTO[n]} aria-label={`${n} estrella${n > 1 ? "s" : ""}`}>
          <Star size={size}
            color={n <= activo ? COLORS.ambar : COLORS.line}
            fill={n <= activo ? COLORS.ambar : "none"} />
        </button>
      ))}
    </div>
  );
}

/* Bloque de calificación dentro de la tarjeta de una solicitud completada.
   Un solo paso: el solicitante elige las estrellas, escribe su comentario
   (opcional) y toca "Enviar calificación". Nada se guarda hasta enviar. Una
   vez enviada se muestra el resumen, con la opción de editarla. */
function BloqueCalificacion({ solicitud, onCalificar, estrellasIniciales = 0 }) {
  const calificada = solicitud.calificacion > 0;
  const [editando, setEditando] = useState(!calificada || estrellasIniciales > 0);
  const [estrellas, setEstrellas] = useState(estrellasIniciales || solicitud.calificacion || 0);
  const [comentario, setComentario] = useState(solicitud.comentarioCalif || "");
  const [enviada, setEnviada] = useState(false);

  const abrirEdicion = () => {
    setEstrellas(solicitud.calificacion || 0);
    setComentario(solicitud.comentarioCalif || "");
    setEditando(true);
  };
  const enviar = () => {
    if (!estrellas) return;
    onCalificar({ calificacion: estrellas, comentarioCalif: comentario.trim() });
    setEditando(false);
    setEnviada(true);
    setTimeout(() => setEnviada(false), 4000);
  };

  if (!editando && calificada) {
    return (
      <div className="mt-2 rounded-md p-2.5 text-left" style={{ background: `${COLORS.verde}0D` }}>
        <div className="flex items-center justify-between gap-2">
          <p className="text-[11px] font-semibold" style={cChar}>Tu calificación</p>
          <button onClick={abrirEdicion} className="text-[10px] font-semibold" style={cOrange}>Editar</button>
        </div>
        <div className="flex items-center gap-2 flex-wrap mt-1">
          <Estrellas valor={solicitud.calificacion} readOnly />
          <span className="text-[11px] font-semibold" style={{ color: COLORS.ambar }}>{CALIF_TEXTO[solicitud.calificacion]}</span>
        </div>
        {solicitud.comentarioCalif && <p className="text-xs mt-1.5" style={cChar}>“{solicitud.comentarioCalif}”</p>}
        {enviada && <p className="text-[11px] mt-1.5 font-semibold" style={{ color: COLORS.verde }}>¡Gracias! Tu calificación fue enviada.</p>}
      </div>
    );
  }

  return (
    <div className="mt-2 rounded-md p-2.5 text-left" style={{ background: `${COLORS.ambar}12` }}>
      <p className="text-[11px] font-semibold mb-1.5" style={cChar}>¿Cómo fue la atención?</p>
      <div className="flex items-center gap-2 flex-wrap">
        <Estrellas valor={estrellas} onChange={setEstrellas} />
        {estrellas > 0
          ? <span className="text-[11px] font-semibold" style={{ color: COLORS.ambar }}>{CALIF_TEXTO[estrellas]}</span>
          : <span className="text-[10px]" style={cSlate}>Toca una estrella para calificar.</span>}
      </div>
      <textarea value={comentario} onChange={(e) => setComentario(e.target.value)} rows={2}
        placeholder="Cuéntanos cómo quedó el trabajo (opcional)"
        className="w-full border rounded-md px-2 py-1.5 text-xs outline-none resize-none mt-2 bg-white" style={inputStyle} />
      <div className="flex items-center gap-2 mt-1.5">
        <button onClick={enviar} disabled={!estrellas}
          className="flex-1 py-2 rounded-md text-xs font-semibold text-white disabled:opacity-40" style={{ background: COLORS.orange }}>
          Enviar calificación
        </button>
        {calificada && (
          <button onClick={() => setEditando(false)} className="px-3 py-2 rounded-md text-xs font-semibold border"
            style={{ borderColor: COLORS.line, color: COLORS.slate }}>
            Cancelar
          </button>
        )}
      </div>
    </div>
  );
}

/* La altura máxima va en estilo en línea, no como clase: los valores
   arbitrarios de Tailwind no existen en la hoja base de este entorno y sin
   ellos el modal crecía más allá de la pantalla, impidiendo subir el scroll. */
/* Campo de texto que conserva lo que la persona escribe y solo confirma el
   cambio al salir del campo o tras una breve pausa. Sin esto, cada tecla
   guardaba el documento completo y la relectura podía devolver una versión
   intermedia, borrando lo tecleado. */
function CampoVivo({ value, onCommit, delay = 700, as = "input", ...props }) {
  const [local, setLocal] = useState(value ?? "");
  const editando = useRef(false);
  const timer = useRef(null);

  // Solo aceptar valores de afuera si la persona no está escribiendo aquí
  useEffect(() => {
    if (!editando.current) setLocal(value ?? "");
  }, [value]);

  useEffect(() => () => clearTimeout(timer.current), []);

  const cambiar = (v) => {
    setLocal(v);
    editando.current = true;
    clearTimeout(timer.current);
    timer.current = setTimeout(() => { editando.current = false; onCommit(v); }, delay);
  };

  const confirmar = () => {
    clearTimeout(timer.current);
    if (!editando.current) return;
    editando.current = false;
    onCommit(local);
  };

  const Tag = as;
  return <Tag {...props} value={local} onChange={(e) => cambiar(e.target.value)} onBlur={confirmar} />;
}

function Modal({ title, onClose, children, wide, xl }) {
  return (
    <div className="fixed inset-0 bg-black/50 flex items-end sm:items-center justify-center p-0 sm:p-4 z-50"
      style={{ overflowY: "auto" }} onClick={onClose}>
      <div
        className={`modal-caja bg-white rounded-t-xl sm:rounded-lg shadow-xl w-full ${xl ? "sm:max-w-5xl" : wide ? "sm:max-w-lg" : "sm:max-w-sm"}`}
        style={{ overflowY: "auto", WebkitOverflowScrolling: "touch" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b sticky top-0 bg-white z-10" style={bLine}>
          <h3 className="font-semibold text-sm" style={cChar}>{title}</h3>
          <button onClick={onClose}><X size={18} color={COLORS.slate} /></button>
        </div>
        <div className={xl ? "p-3 sm:p-4" : "p-5"}>{children}</div>
      </div>
    </div>
  );
}

function Field({ label, children, hint }) {
  return (
    <div>
      <label className="block text-left text-xs font-semibold" style={cSlate}>{label}</label>
      <div className="mt-0.5">{children}</div>
      {hint && <p className="text-[10px] mt-1" style={cSlate}>{hint}</p>}
    </div>
  );
}

const inputCls = "w-full border rounded-md px-3 py-2 text-sm outline-none";
const inputStyle = { borderColor: COLORS.line };

function ReadOnly({ children }) {
  return <p className="text-sm rounded-md px-3 py-2" style={{ background: COLORS.cream, color: COLORS.charcoal }}>{children}</p>;
}

function Stat({ label, value, icon, color, sub }) {
  return (
    <div className="rounded-md p-3 border" style={cardStyle}>
      <div className="flex items-center gap-2">
        <div className="w-7 h-7 rounded flex items-center justify-center shrink-0" style={{ background: `${color}18`, color }}>{icon}</div>
        <p className="text-xs font-semibold leading-tight" style={cSlate}>{label}</p>
      </div>
      <p className="text-2xl font-bold mt-2 leading-none" style={{ color: COLORS.charcoal, fontFamily: "'Barlow Condensed', sans-serif" }}>{value}</p>
      {sub && <p className="text-[10px] mt-1" style={cSlate}>{sub}</p>}
    </div>
  );
}

/* Medidor semicircular: muestra un KPI en días contra un máximo de referencia.
   El arco relleno es proporcional al valor; el número va en el centro. */
/* Tarjeta de confiabilidad: número global + evolución mensual + desglose por
   criticidad. Sustituye al medidor semicircular, que usaba una escala fija de
   0-15 días sin relación con ninguna meta y no permitía ver tendencia. */
function SparklineKPI({ serie, campo, meta, invertido, corta = "d" }) {
  const puntos = serie.filter((p) => p[campo] !== null && p[campo] !== undefined);
  if (puntos.length < 2) {
    return (
      <p className="text-[10px] self-end pb-2" style={cSlate}>
        {puntos.length === 1 ? "La tendencia aparece con el segundo mes." : "Sin histórico todavía."}
      </p>
    );
  }
  const W = 260, H = 62, padX = 10, baseY = 44, topY = 8;
  const valores = puntos.map((p) => p[campo]);
  const max = Math.max(...valores, meta) * 1.15;
  const x = (i) => padX + (i * (W - padX * 2)) / Math.max(1, puntos.length - 1);
  const y = (v) => baseY - (Math.min(v, max) / max) * (baseY - topY);
  const linea = puntos.map((p, i) => `${x(i)},${y(p[campo])}`).join(" ");
  const ultimo = puntos[puntos.length - 1];
  const colorUlt = invertido ? colorVsMeta(ultimo[campo], meta)
    : (ultimo[campo] >= meta ? COLORS.verde : COLORS.ambar);

  return (
    <svg viewBox={`0 0 ${W} ${H}`} className="w-full" style={{ height: 62 }} role="img"
      aria-label="Evolución mensual del indicador">
      <line x1="0" y1={y(meta)} x2={W} y2={y(meta)} stroke={COLORS.verde} strokeWidth="1" strokeDasharray="3 3" opacity="0.6" />
      <text x={W - 2} y={y(meta) - 3} textAnchor="end" style={{ fontSize: 9, fill: COLORS.slate }}>meta {meta} {corta}</text>
      <polyline points={linea} fill="none" stroke={COLORS.orange} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={x(puntos.length - 1)} cy={y(ultimo[campo])} r="3.5" fill={colorUlt} />
      {puntos.map((p, i) => (
        <text key={p.mesKey} x={x(i)} y={H - 4} textAnchor="middle" style={{ fontSize: 9, fill: COLORS.slate }}>{p.mes}</text>
      ))}
    </svg>
  );
}

function TarjetaConfiabilidad({ titulo, modo, valor, unidad = "días", corta = "d", meta, invertido, detalle, serie, campo, desglose, notaDesglose, data, mostrarCosto }) {
  /* Con data (solo en MTTR) cada criticidad abre la lista de las órdenes
     cerradas en el mes con su tiempo de respuesta; la orden se abre en el
     mismo popup. */
  const verOrdenes = invertido && !!data;
  const [lista, setLista] = useState(null);   // null = cerrado · "" = todas · id de criticidad
  const [abierta, setAbierta] = useState(null);
  const cerrar = () => { setLista(null); setAbierta(null); };
  const totalCierres = verOrdenes ? (desglose || []).reduce((n, d) => n + d.cerrados, 0) : 0;
  const hayDato = valor !== null && valor !== undefined;
  const color = invertido ? colorVsMeta(valor, meta) : colorMTBF(valor);
  // Variación contra el mes anterior de la misma serie
  const conDato = (serie || []).filter((p) => p[campo] !== null && p[campo] !== undefined);
  const previo = conDato.length >= 2 ? conDato[conDato.length - 2][campo] : null;
  const delta = hayDato && previo !== null ? valor - previo : null;
  // En MTTR bajar es mejorar; en MTBF es al revés
  const mejora = delta === null ? null : (invertido ? delta < 0 : delta > 0);

  return (
    <div className="border rounded-md p-3" style={cardStyle}>
      <div className="flex items-baseline justify-between gap-2 mb-2">
        <p className="text-xs font-semibold uppercase tracking-wide" style={cSlate}>{titulo}</p>
        {detalle && <span className="text-[10px] shrink-0" style={cSlate}>{detalle}</span>}
      </div>

      <div className="flex items-end gap-3 mb-3">
        <div className="shrink-0">
          <div className="flex items-baseline gap-1.5">
            <span className="text-3xl font-bold leading-none"
              style={{ color: hayDato ? COLORS.charcoal : COLORS.slate, fontFamily: "'Barlow Condensed', sans-serif" }}>
              {hayDato ? valor.toFixed(1) : "—"}
            </span>
            <span className="text-xs" style={cSlate}>{hayDato ? unidad : "sin datos"}</span>
          </div>
          {delta !== null && Math.abs(delta) >= 0.05 ? (
            <span className="inline-block text-[10px] font-semibold px-2 py-0.5 rounded mt-1.5"
              style={{ background: `${mejora ? COLORS.verde : COLORS.rojo}15`, color: mejora ? COLORS.verde : COLORS.rojo }}>
              {delta < 0 ? "↓" : "↑"} {Math.abs(delta).toFixed(1)} vs mes anterior
            </span>
          ) : hayDato && (
            <span className="inline-block text-[10px] px-2 py-0.5 rounded mt-1.5"
              style={{ background: `${color}15`, color }}>
              {invertido ? (valor <= meta ? "dentro de meta" : "sobre la meta") : `meta ${meta} ${corta}`}
            </span>
          )}
        </div>
        <div className="flex-1 min-w-0">
          <SparklineKPI serie={serie || []} campo={campo} meta={meta} invertido={invertido} corta={corta} />
        </div>
      </div>

      {desglose && (
        <div className="border-t pt-2" style={bLine}>
          <p className="text-[10px] mb-1.5" style={cSlate}>{notaDesglose}</p>
          <div className="space-y-1.5">
            {desglose.map((d) => {
              const v = invertido ? d.mttr : d.mtbf;
              const c = invertido ? colorVsMeta(v, d.meta) : colorMTBF(v);
              const pct = v === null ? 0 : Math.min(100, (v / d.meta) * 100);
              const Fila = verOrdenes ? "button" : "div";
              const filaProps = verOrdenes
                ? { type: "button", disabled: !d.cerrados, onClick: () => setLista(d.id),
                    title: d.cerrados ? `Ver las ${d.cerrados} orden(es) de criticidad ${d.label.toLowerCase()}` : undefined,
                    className: "w-full flex items-center gap-2 rounded-sm enabled:hover:bg-black/5 disabled:cursor-default" }
                : { className: "flex items-center gap-2" };
              return (
                <Fila key={d.id} {...filaProps}>
                  <span className="text-[11px] w-12 shrink-0 text-left" style={cChar}>{d.label}</span>
                  <div className="flex-1 h-1.5 rounded-sm overflow-hidden min-w-0" style={{ background: COLORS.line }}>
                    <div style={{ width: `${pct}%`, height: "100%", background: v === null ? COLORS.line : c }} />
                  </div>
                  <span className="text-[11px] font-semibold w-11 text-right shrink-0" style={{ color: v === null ? COLORS.slate : c }}>
                    {v === null ? "—" : `${v.toFixed(1)} ${corta}`}
                  </span>
                  {invertido && <span className="text-[9px] w-12 shrink-0" style={cSlate}>meta {d.meta} {corta}</span>}
                  <span className="text-[9px] w-5 text-right shrink-0" style={cSlate}>{invertido ? d.cerrados : d.fallas}</span>
                </Fila>
              );
            })}
          </div>
          {verOrdenes && totalCierres > 0 && (
            <button type="button" onClick={() => setLista("")} className="w-full text-[11px] font-semibold pt-1.5" style={cOrange}>
              {modo === "atencion" ? "Ver órdenes iniciadas" : "Ver órdenes cerradas"}
            </button>
          )}
        </div>
      )}

      {verOrdenes && lista !== null && (
        <Modal title={abierta ? `Orden ${abierta.codigo}` : modo === "atencion" ? "Tiempo de atención por orden" : "Tiempo de respuesta por orden"} onClose={cerrar} wide>
          <div className="text-left">
            {abierta ? (
              <>
                <button onClick={() => setAbierta(null)} className="flex items-center gap-1 text-xs font-semibold mb-3" style={cOrange}>
                  <ChevronLeft size={14} /> Volver a la lista
                </button>
                <DetalleActividad data={data} onClose={() => setAbierta(null)}
                  item={{ ...abierta, tipo: "correctivo", tarea: abierta.descripcion, ocultarCosto: !mostrarCosto }} />
              </>
            ) : (
              <ListaTiempoRespuesta desglose={desglose} data={data} filtro={lista} onFiltro={setLista} onAbrir={setAbierta} modo={modo} />
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}

/* Órdenes cerradas en el mes con su tiempo de respuesta (del reporte al
   cierre) contra la meta de su criticidad; primero las más pasadas de meta. */
function ListaTiempoRespuesta({ desglose, data, filtro, onFiltro, onAbrir, modo }) {
  const atencion = modo === "atencion";
  const corta = (t, n) => { const x = String(t || "").trim(); return x.length > n ? `${x.slice(0, n).trim()}…` : x; };
  const dias = (s) => (atencion
    ? Math.max(0, (tiemposOrden(s, "correctivo").mtta || 0) / 86400000)
    : Math.max(0, horasEntre(s.fecha, s.hora, s.fechaCompletada, s.horaCompletada) / 24));
  const iniciada = (s) => { const ms = tiemposOrden(s, "correctivo").atendidaEn; const d = ms ? new Date(ms) : null; return d ? `${fmtDMY(fmtDate(d))} ${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}` : "—"; };
  const fmtT = (d) => (d < 1 ? `${Math.round(d * 24)} h` : `${d.toFixed(1)} d`);
  const filas = desglose
    .filter((d) => !filtro || d.id === filtro)
    .flatMap((d) => d.cerradosLista.map((s) => ({ s, d, t: dias(s) })))
    // Primero las más pasadas de su meta (proporción tiempo ÷ meta)
    .sort((a, b) => b.t / b.d.meta - a.t / a.d.meta);
  const total = desglose.reduce((n, d) => n + d.cerrados, 0);
  const chip = (id, label, cant) => (
    <button key={id || "todas"} onClick={() => onFiltro(id)} className="text-[11px] font-semibold px-2 py-1 rounded-md"
      style={filtro === id ? { background: COLORS.charcoal, color: "white" } : { border: `1px solid ${COLORS.line}`, color: COLORS.slate }}>
      {label} <span className="opacity-70">({cant})</span>
    </button>
  );
  const fecha = (f, h) => `${fmtDMY(f)}${h ? ` ${h}` : ""}`;
  return (
    <div className="space-y-3">
      <div className="flex gap-1.5 flex-wrap">
        {chip("", "Todas", total)}
        {desglose.filter((d) => d.cerrados).map((d) => chip(d.id, d.label, d.cerrados))}
      </div>
      <div className="space-y-2">
        {filas.map(({ s, d, t }) => {
          const enMeta = t <= d.meta;
          const c = enMeta ? COLORS.verde : COLORS.rojo;
          return (
            <button key={s.id} onClick={() => onAbrir(s)} className="w-full text-left border rounded-md p-2.5 hover:bg-black/[.02]"
              style={{ ...cardStyle, borderLeft: `3px solid ${c}` }}>
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className="text-xs font-bold flex items-center gap-1.5 flex-wrap" style={cChar}>
                  {s.codigo}
                  <Chip color={CRITICIDAD[d.id].color}>{d.label}</Chip>
                  <span className="font-normal" style={cSlate}>{sedeNombre(data.sedes, s.sedeId)}</span>
                </span>
                <span className="text-xs font-bold" style={{ color: c }}>
                  {fmtT(t)} <span className="text-[10px] font-normal" style={cSlate}>· meta {d.meta} d</span>
                </span>
              </div>
              <p className="text-xs mt-1" style={cChar}>{corta(s.descripcion, 110) || "Sin descripción"}</p>
              <p className="text-[10px] mt-1" style={cSlate}>
                Reportada {fecha(s.fecha, s.hora)} → {atencion ? `iniciada ${iniciada(s)}` : `cerrada ${fecha(s.fechaCompletada, s.horaCompletada)}`}
                {enMeta ? "" : " · fuera de meta"}
              </p>
              <p className="text-[10px] font-semibold mt-1.5" style={cOrange}>Abrir orden ›</p>
            </button>
          );
        })}
        {!filas.length && <Empty>{atencion ? "No hay órdenes iniciadas con esa criticidad en el mes." : "No hay órdenes cerradas con esa criticidad en el mes."}</Empty>}
      </div>
    </div>
  );
}


function SectionTitle({ children, count, action }) {
  return (
    <div className="flex items-center justify-between mb-2 mt-6 first:mt-0 gap-2">
      <p className="text-xs font-semibold uppercase tracking-wide" style={cSlate}>{children}</p>
      <div className="flex items-center gap-2 shrink-0">
        {count !== undefined && <Chip color={COLORS.orange}>{count}</Chip>}
        {action}
      </div>
    </div>
  );
}

function Empty({ children }) {
  return <p className="text-sm py-2" style={cSlate}>{children}</p>;
}

function Tabs({ tabs, active, onChange }) {
  return (
    <div className="flex gap-1 mt-4 overflow-x-auto pb-1 -mx-4 px-4 sm:mx-0 sm:px-0">
      {tabs.map((t) => (
        <button
          key={t.id}
          onClick={() => onChange(t.id)}
          className="flex items-center gap-1.5 px-3 py-2 rounded-md text-xs font-semibold whitespace-nowrap shrink-0"
          style={{
            background: active === t.id ? COLORS.charcoal : "white",
            color: active === t.id ? "white" : COLORS.slate,
            border: `1px solid ${active === t.id ? COLORS.charcoal : COLORS.line}`,
          }}
        >
          {t.icon} {t.label}
        </button>
      ))}
    </div>
  );
}

// Muestra que la base compartida se está releyendo: prueba visible de la conexión
function SyncBadge({ ultimaSync }) {
  const [, tick] = useState(0);
  useEffect(() => { const i = setInterval(() => tick((n) => n + 1), 1000); return () => clearInterval(i); }, []);
  if (!ultimaSync) return null;
  const seg = Math.floor((Date.now() - ultimaSync.getTime()) / 1000);
  const vivo = seg < 15;
  return (
    <span className="hidden sm:inline-flex items-center gap-1.5 text-[10px] shrink-0" style={cSlate}
      title="Los datos son compartidos entre todos los usuarios y se releen cada pocos segundos">
      <span className="w-1.5 h-1.5 rounded-full" style={{ background: vivo ? COLORS.verde : COLORS.ambar }} />
      {seg < 5 ? "Sincronizado" : `hace ${seg}s`}
    </span>
  );
}

function AppHeader({ user, onLogout, sedesTexto, ultimaSync }) {
  const rol = rolDe(user);
  return (
    <div className="flex items-center gap-3 pt-4">
      <img src={logoISE} alt="IndustriaMe" className="h-12 w-auto object-contain shrink-0" />
      <div className="min-w-0 flex-1">
        <p className="font-bold text-sm leading-tight truncate" style={cChar}>{user.nombre}</p>
        <p className="text-[11px] truncate" style={cSlate}>
          {rol.label}{sedesTexto ? ` · ${sedesTexto}` : ""}
        </p>
      </div>
      <img src={logoCliente} alt="Innova Schools" className="hidden sm:block h-9 w-auto object-contain shrink-0" />
      <SyncBadge ultimaSync={ultimaSync} />
      {(user.rol === "admin" || user.rol === "tecnico") && <ActivarPush user={user} />}
      <BotonNotificaciones />
      <button onClick={onLogout} className="w-8 h-8 rounded-md border flex items-center justify-center shrink-0" style={bLine} title="Cerrar sesión">
        <LogOut size={14} color={COLORS.charcoal} />
      </button>
    </div>
  );
}

// Selector de mes reutilizable
function MesSelector({ mes, onChange }) {
  const shift = (d) => {
    const [y, m] = mes.split("-").map(Number);
    const next = new Date(y, m - 1 + d, 1);
    onChange(`${next.getFullYear()}-${String(next.getMonth() + 1).padStart(2, "0")}`);
  };
  return (
    <div className="flex items-center gap-1.5">
      <button onClick={() => shift(-1)} className="w-7 h-7 rounded-md border flex items-center justify-center" style={bLine}>
        <ChevronLeft size={14} color={COLORS.charcoal} />
      </button>
      <p className="text-sm font-bold capitalize text-center" style={{ color: COLORS.charcoal, minWidth: 120 }}>{mesLabel(mes)}</p>
      <button onClick={() => shift(1)} className="w-7 h-7 rounded-md border flex items-center justify-center" style={bLine}>
        <ChevronRight size={14} color={COLORS.charcoal} />
      </button>
    </div>
  );
}

/* Adjuntar foto, con reducción automática antes de subirla.

   Las fotos nuevas se comprimen en el navegador y se suben a Supabase
   Storage; en el documento JSON (el que se carga y guarda entero en cada
   operación) solo queda la URL pública del archivo, no la imagen. Las fotos
   antiguas guardadas en base64 (antes de este cambio) se siguen mostrando
   igual, ya que un data-URL también es un <img src> válido. */
const FOTO_LADO_MAX = 1280;   // píxeles del lado más largo
const FOTO_CALIDAD = 0.72;    // 0 a 1; por encima de 0.8 el peso sube mucho

function comprimirImagen(file) {
  return new Promise((resolve, reject) => {
    const lector = new FileReader();
    lector.onerror = () => reject(new Error("No se pudo leer el archivo"));
    lector.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error("El archivo no es una imagen válida"));
      img.onload = () => {
        let w = img.width, h = img.height;
        if (w > FOTO_LADO_MAX || h > FOTO_LADO_MAX) {
          const escala = FOTO_LADO_MAX / Math.max(w, h);
          w = Math.round(w * escala);
          h = Math.round(h * escala);
        }
        const lienzo = document.createElement("canvas");
        lienzo.width = w;
        lienzo.height = h;
        lienzo.getContext("2d").drawImage(img, 0, 0, w, h);
        lienzo.toBlob(
          (blob) => (blob ? resolve(blob) : reject(new Error("No se pudo comprimir la imagen"))),
          "image/jpeg",
          FOTO_CALIDAD,
        );
      };
      img.src = lector.result;
    };
    lector.readAsDataURL(file);
  });
}

/* Visor de imagen ampliada: se abre encima de cualquier cosa (incluso de un
   Modal, por eso el z-index alto). Clic en cualquier lado, o la X, cierra. */
function ImagenAmpliada({ src, onClose }) {
  return (
    <div className="fixed inset-0 bg-black/85 flex items-center justify-center p-4 z-[70]" onClick={onClose}>
      <button onClick={onClose} className="absolute top-4 right-4 w-9 h-9 rounded-full bg-white/15 flex items-center justify-center">
        <X size={18} color="white" />
      </button>
      <img src={src} alt="" className="max-w-full max-h-full rounded-md object-contain" onClick={(e) => e.stopPropagation()} />
    </div>
  );
}

function FotoUploader({ foto, onChange, readOnly, label = "Foto", carpeta = "general" }) {
  const inputRef = useRef(null);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState("");
  const [ampliada, setAmpliada] = useState(false);

  if (readOnly && !foto) return null;

  // Solo las fotos viejas (formato anterior) pesan como base64; las nuevas
  // son una URL corta y no tiene sentido mostrarles un peso en KB.
  const esBase64 = typeof foto === "string" && foto.startsWith("data:");
  const pesoKB = esBase64 ? Math.round((foto.length * 0.75) / 1024) : 0;

  return (
    <Field label={label}>
      {foto ? (
        <div className="relative inline-block">
          <img src={foto} alt="Evidencia" onClick={() => setAmpliada(true)}
            className="rounded-md max-h-40 border cursor-zoom-in" style={bLine} />
          {!readOnly && (
            <button onClick={() => onChange("")} className="absolute -top-2 -right-2 w-5 h-5 rounded-full bg-white border flex items-center justify-center" style={bLine}>
              <X size={11} color={COLORS.rojo} />
            </button>
          )}
          {pesoKB > 0 && <p className="text-[9px] mt-1" style={cSlate}>{pesoKB} KB</p>}
          {ampliada && <ImagenAmpliada src={foto} onClose={() => setAmpliada(false)} />}
        </div>
      ) : (
        <button onClick={() => inputRef.current?.click()} disabled={cargando}
          className="text-xs font-semibold px-3 py-2 rounded-md border flex items-center gap-1.5 disabled:opacity-50"
          style={{ borderColor: COLORS.line, color: COLORS.charcoal }}>
          <Camera size={13} /> {cargando ? "Subiendo…" : "Adjuntar foto"}
        </button>
      )}

      {error && <p className="text-[10px] mt-1" style={{ color: COLORS.rojo }}>{error}</p>}

      <input ref={inputRef} type="file" accept="image/*" className="hidden"
        onChange={async (e) => {
          const file = e.target.files?.[0];
          e.target.value = "";                 // permite volver a elegir el mismo archivo
          if (!file) return;
          setError("");
          setCargando(true);
          try {
            const blob = await comprimirImagen(file);
            const ruta = `${carpeta}/${uid("foto")}.jpg`;
            onChange(await uploadFile(ruta, blob));
          } catch (err) {
            console.error("[foto]", err);
            setError("No se pudo subir la imagen. Intenta con otra o revisa tu conexión.");
          } finally {
            setCargando(false);
          }
        }} />
    </Field>
  );
}

/* ---------- Informes adjuntos (PDF) ---------- */
const PDF_MAX = 10 * 1024 * 1024;      // lo que admite el almacenamiento
const PDF_ORIGEN_MAX = 80 * 1024 * 1024; // más que esto no lo aguanta un celular

const pesoTexto = (b) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round((b || 0) / 1024))} KB`);
const adjuntosDe = (item) => (Array.isArray(item?.adjuntos) ? item.adjuntos.filter((a) => a?.url) : []);

/* Marca de que la actividad tiene informes: clip y cantidad. */
function Clip({ item }) {
  const n = adjuntosDe(item).length;
  if (!n) return null;
  const texto = `${n} archivo${n === 1 ? "" : "s"} adjunto${n === 1 ? "" : "s"}`;
  return (
    <span className="inline-flex items-center gap-0.5 text-[9px] font-bold align-middle shrink-0" style={cOrange} title={texto} aria-label={texto}>
      <Paperclip size={11} />{n}
    </span>
  );
}

/* Lista de PDF de la actividad. Sin onChange es de solo lectura; "todos" permite
   quitar los de cualquiera (supervisor), si no, solo los propios. */
function AdjuntosPDF({ item, usuarios, onChange, usuario, todos }) {
  const inputRef = useRef(null);
  const [estado, setEstado] = useState("");
  const [aviso, setAviso] = useState("");
  const [error, setError] = useState("");
  const lista = adjuntosDe(item);
  // La subida tarda: se suma sobre la lista vigente, no sobre la de cuando se eligió el archivo
  const vigente = useRef({ lista, onChange });
  useEffect(() => { vigente.current = { lista, onChange }; });

  if (!onChange && !lista.length) return null;

  const subir = async (archivos) => {
    setError(""); setAviso("");
    const nuevos = [];
    const comprimidos = [];
    const fallos = [];
    for (const archivo of archivos) {
      try {
        if (!/\.pdf$/i.test(archivo.name) && archivo.type !== "application/pdf") throw new Error("Solo se admiten archivos PDF.");
        if (archivo.size > PDF_ORIGEN_MAX) throw new Error(`Pesa ${pesoTexto(archivo.size)}: divídelo en partes.`);
        let blob = new Blob([archivo], { type: "application/pdf" });
        const grande = archivo.size > PDF_MAX;
        if (grande) {
          setEstado("Comprimiendo…");
          const { comprimirPdf } = await import("./comprimirPdf.js");
          blob = await comprimirPdf(archivo, PDF_MAX, setEstado);
          comprimidos.push(`${archivo.name}: de ${pesoTexto(archivo.size)} a ${pesoTexto(blob.size)}`);
        }
        setEstado("Subiendo…");
        const url = await uploadFile(`adjuntos/${uid("inf")}.pdf`, blob);
        nuevos.push({
          id: uid("adj"), url, nombre: archivo.name, bytes: blob.size, comprimido: grande,
          usuarioId: usuario?.id || "", sello: `${fmtDate(new Date())} · ${fmtHora(new Date())}`,
        });
      } catch (err) {
        console.error("[adjunto]", err);
        fallos.push(`${archivo.name}: ${/Storage|fetch/i.test(err.message) ? "no se pudo subir, revisa tu conexión." : err.name === "PasswordException" ? "tiene contraseña y no se puede comprimir." : err.message}`);
      }
    }
    if (nuevos.length) vigente.current.onChange?.([...vigente.current.lista, ...nuevos]);
    setEstado("");
    setAviso(comprimidos.length ? `Comprimido (${comprimidos.join("; ")}). Ábrelo y revisa que se lea bien.` : "");
    setError(fallos.join(" "));
  };

  return (
    <Field label={lista.length > 1 ? `Informes adjuntos (${lista.length})` : "Informes adjuntos"}>
      <div className="space-y-1">
        {lista.map((a) => (
          <div key={a.id} className="flex items-center gap-2 border rounded-md px-2 py-1.5 bg-white" style={bLine}>
            <FileText size={16} color={COLORS.rojo} className="shrink-0" />
            <a href={a.url} target="_blank" rel="noreferrer" className="flex-1 min-w-0 text-left">
              <span className="block text-xs font-semibold break-words underline" style={cChar}>{a.nombre || "Informe.pdf"}</span>
              <span className="block text-[9px]" style={cSlate}>
                {[a.bytes ? pesoTexto(a.bytes) : "", a.usuarioId ? usuarioNombre(usuarios, a.usuarioId) : "", a.sello].filter(Boolean).join(" · ")}
              </span>
            </a>
            {onChange && (todos || a.usuarioId === usuario?.id) && (
              <button type="button" title="Quitar archivo" aria-label={`Quitar ${a.nombre}`}
                onClick={() => { if (window.confirm(`¿Quitar "${a.nombre}"?`)) onChange(lista.filter((x) => x.id !== a.id)); }}>
                <X size={13} color={COLORS.rojo} />
              </button>
            )}
          </div>
        ))}
        {onChange && (
          <button type="button" onClick={() => inputRef.current?.click()} disabled={!!estado}
            className="text-xs font-semibold px-3 py-2 rounded-md border border-dashed flex items-center gap-1.5 disabled:opacity-50"
            style={{ borderColor: COLORS.line, color: COLORS.charcoal }}>
            <Paperclip size={13} /> {estado || "Adjuntar PDF"}
          </button>
        )}
      </div>
      {aviso && <p className="text-[10px] mt-1" style={{ color: COLORS.verde }}>{aviso}</p>}
      {error && <p className="text-[10px] mt-1" style={{ color: COLORS.rojo }}>{error}</p>}
      <input ref={inputRef} type="file" accept="application/pdf,.pdf" multiple className="hidden"
        onChange={(e) => {
          const archivos = [...(e.target.files || [])];
          e.target.value = "";
          if (archivos.length) subir(archivos);
        }} />
    </Field>
  );
}

/* Fotos de evidencia del técnico. Antes era una sola (campo "foto"); ahora
   se guardan en "fotos". En un servicio que viene de una solicitud, "foto"
   es la imagen de la solicitud, así que no cuenta como evidencia. */
function fotosDe(item) {
  if (Array.isArray(item?.fotos)) return item.fotos.filter(Boolean);
  if (item?.tipo === "servicio" || item?.esServicio || item?.trabajo !== undefined) {
    return item.desdeSolicitud || !item.foto ? [] : [item.foto];
  }
  return item?.foto ? [item.foto] : [];
}

/* Imagen que trae la solicitud (en servicios migrados quedó en "foto"). */
function fotoSolicitudDe(item) {
  return item?.fotoSolicitante || (item?.desdeSolicitud ? item.foto : "") || "";
}

/* Fotos que trae la solicitud. Antes una sola ("fotoSolicitante"); ahora
   pueden ser varias ("fotosSolicitante"). "fotoSolicitante" sigue siendo la
   primera, para los registros y reportes anteriores. */
function fotosSolicitudDe(item) {
  if (Array.isArray(item?.fotosSolicitante) && item.fotosSolicitante.length) return item.fotosSolicitante.filter(Boolean);
  const una = fotoSolicitudDe(item);
  return una ? [una] : [];
}
const patchFotosSolicitud = (fotos) => ({ fotosSolicitante: fotos, fotoSolicitante: fotos[0] || "" });

/* Patch para guardar la evidencia: en órdenes y solicitudes "foto" sigue
   siendo la primera, para los reportes y registros anteriores. */
function patchFotos(item, fotos) {
  const esServ = item?.tipo === "servicio";
  return esServ ? { fotos } : { fotos, foto: fotos[0] || "" };
}

/* Varias fotos de evidencia: miniaturas que se amplían, se quitan y se suman. */
function FotosEvidencia({ fotos = [], onChange, readOnly, label = "Evidencia del técnico", carpeta = "general" }) {
  const inputRef = useRef(null);
  const [cargando, setCargando] = useState(false);
  const [error, setError] = useState("");
  const [ampliada, setAmpliada] = useState(null);

  if (readOnly && !fotos.length) return null;

  return (
    <Field label={fotos.length > 1 ? `${label} (${fotos.length})` : label}>
      <div className="flex flex-wrap gap-2 items-start">
        {fotos.map((f, i) => (
          <div key={f + i} className="relative">
            <img src={f} alt={`Evidencia ${i + 1}`} onClick={() => setAmpliada(f)}
              className="rounded-md h-16 w-16 object-cover border cursor-zoom-in" style={bLine} />
            {!readOnly && (
              <button onClick={() => onChange(fotos.filter((_, j) => j !== i))} title="Quitar foto"
                className="absolute -top-2 -right-2 w-5 h-5 rounded-full bg-white border flex items-center justify-center" style={bLine}>
                <X size={11} color={COLORS.rojo} />
              </button>
            )}
          </div>
        ))}
        {!readOnly && (
          <button onClick={() => inputRef.current?.click()} disabled={cargando}
            className="h-16 w-16 text-[10px] font-semibold rounded-md border border-dashed flex flex-col items-center justify-center gap-0.5 disabled:opacity-50 leading-tight text-center"
            style={{ borderColor: COLORS.line, color: COLORS.charcoal }}>
            <Camera size={16} /> {cargando ? "Subiendo…" : fotos.length ? "Agregar otra" : "Adjuntar foto"}
          </button>
        )}
      </div>
      {error && <p className="text-[10px] mt-1" style={{ color: COLORS.rojo }}>{error}</p>}
      {ampliada && <ImagenAmpliada src={ampliada} onClose={() => setAmpliada(null)} />}
      <input ref={inputRef} type="file" accept="image/*" multiple className="hidden"
        onChange={async (e) => {
          const files = [...(e.target.files || [])];
          e.target.value = "";
          if (!files.length) return;
          setError(""); setCargando(true);
          try {
            const nuevas = [];
            for (const file of files) {
              const blob = await comprimirImagen(file);
              nuevas.push(await uploadFile(`${carpeta}/${uid("foto")}.jpg`, blob));
            }
            onChange([...fotos, ...nuevas]);
          } catch (err) {
            console.error("[fotos]", err);
            setError("No se pudo subir alguna imagen. Intenta de nuevo o revisa tu conexión.");
          } finally { setCargando(false); }
        }} />
    </Field>
  );
}

/* Satisfacción del servicio: promedio de estrellas y su distribución.
   Tocar una barra (o "Ver calificaciones") abre la lista de órdenes
   calificadas; desde ahí se abre cada orden con sus observaciones y el
   comentario del solicitante. */
function TarjetaSatisfaccion({ sat, data, mostrarCosto }) {
  const color = sat.promedio === null ? COLORS.slate
    : sat.promedio >= 4.5 ? COLORS.verde : sat.promedio >= 3.5 ? COLORS.ambar : COLORS.rojo;
  const max = Math.max(1, ...sat.dist.map((d) => d.cant));
  const [lista, setLista] = useState(null);   // null = cerrado · 0 = todas · 1..5 = estrellas
  const [abierta, setAbierta] = useState(null);   // orden abierta dentro del popup
  const cerrar = () => { setLista(null); setAbierta(null); };

  return (
    <div className="border rounded-md p-3" style={cardStyle}>
      <p className="text-xs font-semibold uppercase tracking-wide mb-2" style={cSlate}>Satisfacción del servicio</p>

      <div className="flex items-center gap-3 mb-3">
        <span className="text-3xl font-bold leading-none" style={{ color, fontFamily: "'Barlow Condensed', sans-serif" }}>
          {sat.promedio === null ? "—" : sat.promedio.toFixed(1)}
        </span>
        <div className="min-w-0">
          <Estrellas valor={Math.round(sat.promedio || 0)} size={14} readOnly />
          <p className="text-[10px] mt-0.5" style={cSlate}>
            {sat.total > 0 ? `${sat.total} de ${sat.cerradas} solicitudes calificadas` : "Aún sin calificaciones"}
          </p>
        </div>
      </div>

      {sat.total > 0 ? (
        <div className="space-y-1">
          {sat.dist.map((d) => (
            <button key={d.n} type="button" disabled={!d.cant} onClick={() => setLista(d.n)}
              title={d.cant ? `Ver las ${d.cant} calificación(es) de ${d.n} estrella(s)` : undefined}
              className="w-full flex items-center gap-2 rounded-sm enabled:hover:bg-black/5 disabled:cursor-default">
              <span className="text-[10px] w-6 shrink-0 flex items-center gap-0.5" style={cSlate}>
                {d.n}<Star size={9} color={COLORS.ambar} fill={COLORS.ambar} />
              </span>
              <div className="flex-1 h-2 rounded-sm overflow-hidden" style={{ background: COLORS.line }}>
                <div style={{ width: `${(d.cant / max) * 100}%`, background: COLORS.ambar, height: "100%" }} />
              </div>
              <span className="text-[10px] w-4 text-right shrink-0" style={cSlate}>{d.cant}</span>
            </button>
          ))}
          <button type="button" onClick={() => setLista(0)} className="w-full text-[11px] font-semibold pt-1.5" style={cOrange}>
            Ver calificaciones
          </button>
        </div>
      ) : (
        <p className="text-[11px]" style={cSlate}>
          Las calificaciones aparecen cuando los solicitantes valoran una solicitud cerrada.
        </p>
      )}

      {sat.sinCalificar > 0 && sat.total > 0 && (
        <p className="text-[10px] mt-2 pt-2 border-t" style={{ ...cSlate, borderColor: COLORS.line }}>
          {sat.sinCalificar} cerrada(s) todavía sin calificar.
        </p>
      )}

      {lista !== null && (
        <Modal title={abierta ? `Orden ${abierta.codigo}` : "Calificaciones del servicio"} onClose={cerrar} wide>
          <div className="text-left">
            {abierta ? (
              <>
                <button onClick={() => setAbierta(null)} className="flex items-center gap-1 text-xs font-semibold mb-3" style={cOrange}>
                  <ChevronLeft size={14} /> Volver a las calificaciones
                </button>
                <DetalleActividad data={data} onClose={() => setAbierta(null)}
                  item={{ ...abierta, tipo: "correctivo", tarea: abierta.descripcion, ocultarCosto: !mostrarCosto }} />
              </>
            ) : (
              <ListaCalificaciones sat={sat} data={data} filtro={lista} onFiltro={setLista} onAbrir={setAbierta} />
            )}
          </div>
        </Modal>
      )}
    </div>
  );
}

/* Lista de órdenes calificadas: resumen de cada una (código, sede, fecha de
   cierre, estrellas, descripción corta y comentario), filtrable por estrellas. */
function ListaCalificaciones({ sat, data, filtro, onFiltro, onAbrir }) {
  const corta = (t, n) => { const x = String(t || "").trim(); return x.length > n ? `${x.slice(0, n).trim()}…` : x; };
  const filas = sat.calificadas
    .filter((s) => !filtro || Number(s.calificacion) === filtro)
    .sort((a, b) => (b.fechaCompletada || "").localeCompare(a.fechaCompletada || ""));
  const chip = (n, label, cant) => (
    <button key={n} onClick={() => onFiltro(n)} className="text-[11px] font-semibold px-2 py-1 rounded-md flex items-center gap-1"
      style={filtro === n ? { background: COLORS.charcoal, color: "white" } : { border: `1px solid ${COLORS.line}`, color: COLORS.slate }}>
      {label} <span className="opacity-70">({cant})</span>
    </button>
  );
  return (
    <div className="space-y-3">
      <div className="flex gap-1.5 flex-wrap">
        {chip(0, "Todas", sat.total)}
        {sat.dist.filter((d) => d.cant).map((d) => chip(d.n, `${d.n}★`, d.cant))}
      </div>
      <div className="space-y-2">
        {filas.map((s) => (
          <button key={s.id} onClick={() => onAbrir(s)} className="w-full text-left border rounded-md p-2.5 hover:bg-black/[.02]"
            style={{ ...cardStyle, borderLeft: `3px solid ${s.calificacion >= 4 ? COLORS.verde : s.calificacion === 3 ? COLORS.ambar : COLORS.rojo}` }}>
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <span className="text-xs font-bold" style={cChar}>{s.codigo}
                <span className="font-normal" style={cSlate}> · {sedeNombre(data.sedes, s.sedeId)}{s.fechaCompletada ? ` · cerrada ${fmtDMY(s.fechaCompletada)}` : ""}</span>
              </span>
              <Estrellas valor={Number(s.calificacion)} size={12} readOnly />
            </div>
            <p className="text-xs mt-1" style={cChar}>{corta(s.descripcion, 110) || "Sin descripción"}</p>
            {s.comentarioCalif && <p className="text-[11px] mt-1 italic" style={cSlate}>“{corta(s.comentarioCalif, 140)}”</p>}
            <p className="text-[10px] font-semibold mt-1.5" style={cOrange}>Abrir orden ›</p>
          </button>
        ))}
        {!filas.length && <Empty>No hay órdenes con esa calificación.</Empty>}
      </div>
    </div>
  );
}

/* ============================================================================
   DETALLE DE ORDEN DE TRABAJO  ·  vista completa de solo lectura

   Cualquier tarjeta del sistema puede abrirla llamando useDetalle()(item),
   sin tener que entrar al modo edición.
   ========================================================================= */

const DetalleCtx = React.createContext(() => {});
const useDetalle = () => React.useContext(DetalleCtx);

/* Botón discreto que abre el detalle desde cualquier tarjeta. */
function BotonDetalle({ item, size = 14, className = "" }) {
  const ver = useDetalle();
  return (
    <button
      onClick={(e) => { e.stopPropagation(); ver(item); }}
      title="Ver detalle completo"
      className={`shrink-0 opacity-60 hover:opacity-100 ${className}`}
    >
      <Info size={size} color={COLORS.slate} />
    </button>
  );
}

function Dato({ label, children }) {
  if (!children) return null;
  return (
    <div className="min-w-0">
      <p className="text-[9px] font-semibold uppercase tracking-wide" style={cSlate}>{label}</p>
      <p className="text-xs break-words" style={cChar}>{children}</p>
    </div>
  );
}

function DetalleActividad({ item, data, onClose }) {
  const esServ = item.tipo === "servicio";
  const esPrev = item.tipo === "preventivo";
  // Un pendiente todavía no tiene orden creada: no lleva código ni estado
  const sinActivar = !item.codigo;
  const sem = sinActivar ? semaforoDe(item) : null;
  const t = tiempoActividad(item);
  const costoCon = costoConsumos(item);
  const costo = esServ ? costoServicio(item) : costoCon;
  const matInfo = MAT_ESTADO[item.materialesEstado];

  // Los servicios se ven igual para todos: misma ficha, con o sin montos
  if (esServ) {
    const conCostos = !item.ocultarCosto;
    return (
      <div className="space-y-3">
        <FichaServicio srv={item} data={data} costos={conCostos} />
        {conCostos && (item.consumos || []).length > 0 && (
          <div>
            <div className="flex items-center justify-between mb-1">
              <p className="text-[10px] font-semibold uppercase tracking-wide" style={cSlate}>Consumo de bodega</p>
              <Chip color={COLORS.orange}>{money(costoCon)}</Chip>
            </div>
            <div className="space-y-1">
              {item.consumos.map((c) => (
                <div key={c.id} className="flex items-center justify-between text-xs border rounded-md px-2 py-1.5" style={bLine}>
                  <span style={cChar}>{c.nombre} · {c.cantidad} {c.unidad}</span>
                  <span className="font-semibold" style={cOrange}>{money(c.cantidad * c.costoUnitario)}</span>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {/* Cabecera */}
      <div className="rounded-md p-3" style={{ background: COLORS.cream, borderLeft: `3px solid ${tipoMeta(item.tipo).color}` }}>
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-1.5 flex-wrap">
            <TipoChip tipo={item.tipo} />
            {item.codigo
              ? <span className="text-sm font-bold" style={cChar}>{item.codigo}</span>
              : <span className="text-xs font-semibold" style={cSlate}>Aún sin orden generada</span>}
            {item.criticidad && <Chip color={CRITICIDAD[item.criticidad].color}>{CRITICIDAD[item.criticidad].label}</Chip>}
          </div>
          {sinActivar
            ? <Chip color={sem.color}>{sem.label}</Chip>
            : <EstadoChip estado={item.estado} />}
        </div>
        <p className="text-sm font-semibold mt-2" style={cChar}>{item.tarea || item.descripcion}</p>
        <p className="text-xs mt-0.5" style={cSlate}>{ubicacionTexto(data.sedes, item)}</p>
      </div>

      {/* Datos generales */}
      <div className="grid grid-cols-2 gap-2.5">
        <Dato label={esServ ? "Proveedor" : "Responsable"}>
          {esServ ? (item.proveedor || "Sin proveedor")
            : sinActivar ? "Por asignar"
            : usuarioNombre(data.usuarios, item.tecnicoId)}
        </Dato>
        <Dato label="Programada">
          {sinActivar ? "Pendiente de programar" : (item.fechaProgramada || "—")}
        </Dato>
        {sinActivar && esPrev && (
          <Dato label="Último mantenimiento">{item.ultimoMantenimiento || "Sin registro previo"}</Dato>
        )}
        {sinActivar && esPrev && item.fechaInicial && !fechaInicialRealizada(item) && (
          <Dato label="Fecha de inicio">{item.fechaInicial}</Dato>
        )}
        {item.solicitanteId && (
          <Dato label="Solicitó">{`${usuarioNombre(data.usuarios, item.solicitanteId)} · ${(esServ ? item.fechaReporte : item.fecha) || ""} ${(esServ ? item.horaReporte : item.hora) || ""}`}</Dato>
        )}
        {esPrev && item.frecuencia && <Dato label="Frecuencia">{item.frecuencia}</Dato>}
        {item.categoria && <Dato label="Categoría">{item.categoria}</Dato>}
        <Dato label={t.real ? "Tiempo real" : "Tiempo estimado"}>{t.txt}</Dato>
        {item.fechaCompletada && (
          <Dato label="Cierre">{`${item.fechaCompletada}${item.horaCompletada ? ` · ${item.horaCompletada}` : ""}`}</Dato>
        )}
        {costo > 0 && !item.ocultarCosto && <Dato label="Costo">{money(costo)}</Dato>}
      </div>

      {/* Procedimiento */}
      {esServ && novedadServicio(item) && (
        <Field label="Detalle de novedad">
          <p className="text-xs whitespace-pre-wrap rounded-md p-2.5" style={{ background: COLORS.paper, color: COLORS.charcoal }}>
            {novedadServicio(item)}
          </p>
        </Field>
      )}
      {item.detalle && (
        <Field label="Detalle del trabajo">
          <p className="text-xs whitespace-pre-wrap rounded-md p-2.5" style={{ background: COLORS.paper, color: COLORS.charcoal }}>
            {item.detalle}
          </p>
        </Field>
      )}

      {(item.checklist || item.procedimientoPasos || []).length > 0 && (
        <ChecklistEjecucion items={item.checklist || item.procedimientoPasos} readOnly compacto />
      )}

      {item.observaciones && <Field label="Registro de la orden"><RegistroOrden texto={item.observaciones} /></Field>}

      {/* Consumo de bodega */}
      {!item.ocultarCosto && (item.consumos || []).length > 0 && (
        <div>
          <div className="flex items-center justify-between mb-1">
            <p className="text-[10px] font-semibold uppercase tracking-wide" style={cSlate}>Consumo de bodega</p>
            <Chip color={COLORS.orange}>{money(costoCon)}</Chip>
          </div>
          <div className="space-y-1">
            {item.consumos.map((c) => (
              <div key={c.id} className="flex items-center justify-between text-xs border rounded-md px-2 py-1.5" style={bLine}>
                <span style={cChar}>{c.nombre} · {c.cantidad} {c.unidad}</span>
                <span className="font-semibold" style={cOrange}>{money(c.cantidad * c.costoUnitario)}</span>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Materiales comprados (registro anterior, solo consulta) */}
      {(item.materiales || []).length > 0 && (
        <div>
          <div className="flex items-center justify-between mb-1">
            <p className="text-[10px] font-semibold uppercase tracking-wide" style={cSlate}>Materiales comprados · registro anterior</p>
            {matInfo && <Chip color={matInfo.color}>{matInfo.label}</Chip>}
          </div>
          <div className="space-y-1">
            {item.materiales.map((m) => (
              <div key={m.id} className="flex items-center justify-between text-xs border rounded-md px-2 py-1.5" style={bLine}>
                <span style={cChar}>{m.nombre} · {m.cantidad} {m.unidad}</span>
                <span className="font-semibold" style={cOrange}>{money(m.cantidad * m.costoUnitario)}</span>
              </div>
            ))}
          </div>
          {item.materialesLiquidados && (
            <p className="text-[10px] mt-1" style={cSlate}>Solo consulta: su costo ya está incluido en el consumo de bodega.</p>
          )}
        </div>
      )}

      {/* Calificación del solicitante */}
      {item.calificacion > 0 && !item.sinCalificacion && (
        <div className="rounded-md p-2.5" style={{ background: `${COLORS.ambar}12` }}>
          <p className="text-[10px] font-semibold uppercase tracking-wide mb-1" style={cSlate}>Calificación del solicitante</p>
          <div className="flex items-center gap-2 flex-wrap">
            <Estrellas valor={item.calificacion} size={14} readOnly />
            <span className="text-[11px] font-semibold" style={{ color: COLORS.ambar }}>{CALIF_TEXTO[item.calificacion]}</span>
          </div>
          {item.comentarioCalif && <p className="text-xs mt-1.5" style={cChar}>“{item.comentarioCalif}”</p>}
        </div>
      )}

      {sinActivar && (
        <p className="text-[11px] rounded-md p-2.5" style={{ background: COLORS.cream, color: COLORS.slate }}>
          {esPrev
            ? "Tarea del plan preventivo todavía sin activar. Al activarla se genera su orden de trabajo con código propio."
            : "Solicitud sin programar. Al activarla se le asigna técnico y fecha."}
        </p>
      )}

      <FotosEvidencia fotos={fotosSolicitudDe(item)} readOnly label="Fotos del solicitante" />

      <FotosEvidencia fotos={fotosDe(item)} readOnly />
      <AdjuntosPDF item={item} usuarios={data.usuarios} />
    </div>
  );
}

/* Ficha de un servicio, la misma para supervisor, cliente, técnico y
   solicitante. "costos" decide si se muestran montos (el técnico y el
   solicitante no los ven). srv es el servicio tal como se guarda: "fecha"
   es la fecha programada y el reporte está en fechaReporte/horaReporte. */
function FichaServicio({ srv, data, costos = true }) {
  const [prog, setProg] = useState("");
  const novedad = novedadServicio(srv);
  const aprobado = srv.presupuestoAprobado != null && !["por_definir", "por_aprobar"].includes(srv.estado);

  const pdf = async () => {
    setProg("Preparando…");
    try {
      const blob = await generarPDF(construirServicioHTML(srv, data, { costos }), { onProgreso: setProg });
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = `servicio-${srv.codigo || "servicio"}.pdf`;
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (e) {
      console.error("[pdf servicio]", e);
    } finally { setProg(""); }
  };

  const bloque = (titulo, texto, fondo = COLORS.paper) => texto ? (
    <div>
      <p className="text-[10px] font-semibold uppercase tracking-wide mb-1" style={cSlate}>{titulo}</p>
      <p className="text-xs whitespace-pre-wrap rounded-md p-2.5" style={{ background: fondo, color: COLORS.charcoal }}>{texto}</p>
    </div>
  ) : null;

  return (
    <div className="space-y-2.5 text-left">
      <div className="rounded-md p-3" style={{ background: COLORS.cream, borderLeft: "3px solid #7B5EA7" }}>
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-1.5 flex-wrap">
            <TipoChip tipo="servicio" />
            <span className="text-sm font-bold" style={cChar}>{srv.codigo}</span>
            {srv.criticidad && CRITICIDAD[srv.criticidad] && <Chip color={CRITICIDAD[srv.criticidad].color}>{CRITICIDAD[srv.criticidad].label}</Chip>}
          </div>
          <EstadoChip estado={srv.estado} />
        </div>
        <p className="text-sm font-semibold mt-2" style={cChar}>{tituloServicio(srv)}</p>
        <p className="text-xs mt-0.5" style={cSlate}>{ubicacionTexto(data.sedes, srv)}</p>
      </div>

      <div className="grid grid-cols-2 gap-2.5">
        <Dato label="Sede">{sedeNombre(data.sedes, srv.sedeId)}</Dato>
        <Dato label="Solicitó">
          {srv.solicitanteId
            ? `${usuarioNombre(data.usuarios, srv.solicitanteId)} · ${srv.fechaReporte || srv.createdAt || ""} ${srv.horaReporte || ""}`
            : (srv.createdAt || "—")}
        </Dato>
        <Dato label="Tipo de proveedor">{srv.tipoProveedor || "Por definir"}</Dato>
        <Dato label="Proveedor">{srv.proveedor || "Se asigna tras la aprobación"}</Dato>
        <Dato label="Fecha programada">{srv.fecha || "Sin fecha"}</Dato>
        {srv.fechaCompletada && (
          <Dato label="Finalizado">{`${srv.fechaCompletada}${srv.horaCompletada ? ` · ${srv.horaCompletada}` : ""}`}</Dato>
        )}
        {costos && srv.presupuesto > 0 && <Dato label="Presupuesto estimado">{money(srv.presupuesto)}</Dato>}
        {costos && aprobado && <Dato label="Valor aprobado">{money(srv.presupuestoAprobado)}</Dato>}
      </div>

      {bloque("Detalle de novedad", novedad, COLORS.cream)}
      {bloque("Detalle del trabajo", srv.detalle)}
      {srv.observaciones && (
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-wide mb-1" style={cSlate}>Registro de la orden</p>
          <RegistroOrden texto={srv.observaciones} />
        </div>
      )}
      {bloque("Novedades del servicio", srv.resolucion)}
      {srv.motivoRechazo && bloque("Motivo del rechazo", srv.motivoRechazo, `${COLORS.rojo}12`)}

      <FotosEvidencia fotos={fotosSolicitudDe(srv)} readOnly label="Fotos de la solicitud" />
      <FotosEvidencia fotos={fotosDe({ ...srv, tipo: "servicio" })} readOnly />
      <AdjuntosPDF item={srv} usuarios={data.usuarios} />

      <button onClick={pdf} disabled={!!prog}
        className="w-full flex items-center justify-center gap-1.5 text-xs font-semibold py-2 rounded-md text-white disabled:opacity-60"
        style={{ background: COLORS.orange }}>
        <FileText size={13} /> {prog || "Generar PDF"}
      </button>
    </div>
  );
}

/* Envuelve una vista para que sus tarjetas puedan abrir el detalle. */
function ProveedorDetalle({ data, children }) {
  const [item, setItem] = useState(null);
  return (
    <DetalleCtx.Provider value={setItem}>
      {children}
      {item && (
        <Modal title="Detalle de la orden" onClose={() => setItem(null)} wide>
          <DetalleActividad item={item} data={data} onClose={() => setItem(null)} />
        </Modal>
      )}
    </DetalleCtx.Provider>
  );
}

/* ============================================================================
   PROCEDIMIENTO POR PASOS
   El plan define los pasos; la orden guarda una copia con los valores que el
   técnico llena en campo. Dos componentes: editor (plan) y ejecución (OT).
   ========================================================================= */

/* --- Editor de pasos, dentro del formulario del plan --- */
function EditorProcedimiento({ pasos, onChange }) {
  const set = (id, patch) => onChange(pasos.map((p) => (p.id === id ? { ...p, ...patch } : p)));
  const agregar = (tipo) => onChange([...pasos, { id: uid("paso"), tipo, texto: "", unidad: "" }]);
  const quitar = (id) => onChange(pasos.filter((p) => p.id !== id));
  const mover = (i, d) => {
    const j = i + d;
    if (j < 0 || j >= pasos.length) return;
    const c = [...pasos];
    [c[i], c[j]] = [c[j], c[i]];
    onChange(c);
  };

  return (
    <div>
      <div className="space-y-1.5">
        {pasos.map((p, i) => {
          const meta = TIPOS_PASO[p.tipo] || TIPOS_PASO.texto;
          return (
            <div key={p.id} className="border rounded-md p-2" style={{ borderColor: COLORS.line, background: p.tipo === "texto" ? COLORS.paper : "white" }}>
              <div className="flex items-center gap-1.5 mb-1.5">
                <span className="text-[9px] font-bold w-4 text-center shrink-0" style={cSlate}>{i + 1}</span>
                <select value={p.tipo}
                  onChange={(e) => set(p.id, { tipo: e.target.value, unidad: e.target.value === "numero" ? p.unidad : "" })}
                  className="border rounded px-1.5 py-1 text-[11px] shrink-0" style={bLine}>
                  {TIPOS_PASO_IDS.map((t) => <option key={t} value={t}>{TIPOS_PASO[t].icon} {TIPOS_PASO[t].label}</option>)}
                </select>
                {p.tipo === "numero" && (
                  <input value={p.unidad} onChange={(e) => set(p.id, { unidad: e.target.value })}
                    placeholder="Unidad" title="Unidad de medida (V, A, °C, psi…)"
                    className="w-16 border rounded px-1.5 py-1 text-[11px] outline-none shrink-0" style={bLine} />
                )}
                <span className="flex-1" />
                <button onClick={() => mover(i, -1)} disabled={i === 0} className="disabled:opacity-25 px-0.5" title="Subir">
                  <ChevronUp size={13} color={COLORS.slate} />
                </button>
                <button onClick={() => mover(i, 1)} disabled={i === pasos.length - 1} className="disabled:opacity-25 px-0.5" title="Bajar">
                  <ChevronDown size={13} color={COLORS.slate} />
                </button>
                <button onClick={() => quitar(p.id)} className="px-0.5" title="Eliminar paso">
                  <Trash2 size={13} color={COLORS.slate} />
                </button>
              </div>
              <input value={p.texto} onChange={(e) => set(p.id, { texto: e.target.value })}
                placeholder={
                  p.tipo === "texto" ? "Instrucción o encabezado…" :
                  p.tipo === "check" ? "Acción a marcar. Ej. Desconectar breaker principal" :
                  p.tipo === "numero" ? "Qué se mide. Ej. Voltaje Línea 1" :
                  p.tipo === "validacion" ? "Qué se valida. Ej. Temperatura dentro de rango" :
                  "Qué se evalúa. Ej. Estado de caja térmica"
                }
                className="w-full border rounded px-2 py-1.5 text-xs outline-none" style={bLine} />
              <p className="text-[9px] mt-1" style={cSlate}>{meta.desc}</p>
            </div>
          );
        })}
        {pasos.length === 0 && <Empty>Sin pasos todavía. Agrega el primero abajo.</Empty>}
      </div>

      <div className="flex gap-1.5 mt-2 flex-wrap">
        {TIPOS_PASO_IDS.map((t) => (
          <button key={t} onClick={() => agregar(t)}
            className="flex items-center gap-1 text-[11px] font-semibold px-2 py-1.5 rounded-md border"
            style={{ borderColor: COLORS.line, color: COLORS.charcoal }} title={TIPOS_PASO[t].desc}>
            <Plus size={11} /> {TIPOS_PASO[t].label}
          </button>
        ))}
      </div>
    </div>
  );
}

/* --- Vista previa / ejecución del checklist ---
   readOnly = true muestra los resultados sin permitir cambios (detalle,
   histórico, plan). Sin readOnly, el técnico llena los valores en campo. */
function ChecklistEjecucion({ items, onChange, readOnly, compacto }) {
  const set = (id, valor) => onChange((items || []).map((x) => (x.id === id ? { ...x, valor } : x)));
  const av = avanceChecklist(items);

  if (!items || items.length === 0) return null;

  return (
    <div>
      {/* El encabezado va siempre; el contador solo si hay pasos que llenar */}
      <div className="flex items-center justify-between gap-2 mb-2">
        <p className="text-[10px] font-semibold uppercase tracking-wide" style={cSlate}>Procedimiento</p>
        {av.total > 0 && (
          <div className="flex items-center gap-1.5">
            {av.alertas.length > 0 && <Chip color={COLORS.rojo}>{av.alertas.length} en alerta</Chip>}
            <Chip color={av.pendientes === 0 ? COLORS.verde : COLORS.slate}>{av.hechos}/{av.total}</Chip>
          </div>
        )}
      </div>

      <div className="space-y-1.5">
        {items.map((p, i) => {
          if (p.tipo === "texto") {
            return (
              <p key={p.id} className="text-xs font-semibold pt-1" style={cChar}>{p.texto}</p>
            );
          }

          const sinLlenar = p.tipo === "check" ? p.valor !== true : (p.valor === "" || p.valor == null);

          return (
            <div key={p.id} className="border rounded-md px-2.5 py-2"
              style={{ borderColor: sinLlenar && !readOnly ? COLORS.line : `${COLORS.verde}55`, background: "white" }}>

              {p.tipo === "check" && (
                <button disabled={readOnly} onClick={() => set(p.id, !p.valor)}
                  className="flex items-center gap-2 w-full text-left disabled:cursor-default">
                  <span className="w-4 h-4 rounded border flex items-center justify-center shrink-0"
                    style={{ borderColor: p.valor ? COLORS.verde : COLORS.line, background: p.valor ? COLORS.verde : "white" }}>
                    {p.valor && <CheckCircle2 size={11} color="white" />}
                  </span>
                  <span className="text-xs" style={{ ...cChar, textDecoration: p.valor ? "line-through" : "none", opacity: p.valor ? 0.65 : 1 }}>
                    {p.texto}
                  </span>
                </button>
              )}

              {p.tipo === "numero" && (
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs min-w-0" style={cChar}>
                    {p.texto}{p.unidad ? <span style={cSlate}> ({p.unidad})</span> : null}
                  </span>
                  {readOnly ? (
                    <span className="text-xs font-bold shrink-0" style={p.valor === "" ? cSlate : cOrange}>
                      {p.valor === "" || p.valor == null ? "sin dato" : `${p.valor}${p.unidad ? " " + p.unidad : ""}`}
                    </span>
                  ) : (
                    <CampoVivo type="text" inputMode="decimal" value={p.valor} onCommit={(v) => set(p.id, String(v).trim().replace(",", "."))}
                      placeholder="—" className="w-20 border rounded px-2 py-1 text-xs text-right outline-none shrink-0"
                      style={{ borderColor: p.valor === "" ? COLORS.line : COLORS.orange }} />
                  )}
                </div>
              )}

              {p.tipo === "validacion" && (
                <div className={`flex items-center justify-between gap-2 ${compacto ? "" : "flex-wrap"}`}>
                  <span className="text-xs min-w-0" style={cChar}>{p.texto}</span>
                  <div className="flex gap-1 shrink-0">
                    {["si", "no"].map((v) => (
                      <button key={v} disabled={readOnly} onClick={() => set(p.id, p.valor === v ? "" : v)}
                        className="text-[11px] font-semibold px-2.5 py-1 rounded border disabled:cursor-default"
                        style={{
                          borderColor: p.valor === v ? VALIDACION[v].color : COLORS.line,
                          background: p.valor === v ? `${VALIDACION[v].color}18` : "white",
                          color: p.valor === v ? VALIDACION[v].color : COLORS.slate,
                          opacity: readOnly && p.valor !== v ? 0.35 : 1,
                        }}>
                        {VALIDACION[v].label}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {p.tipo === "estado" && (
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-xs min-w-0" style={cChar}>{p.texto}</span>
                  <div className="flex gap-1 shrink-0">
                    {ESTADO_PASO_IDS.map((v) => (
                      <button key={v} disabled={readOnly} onClick={() => set(p.id, p.valor === v ? "" : v)}
                        className="text-[11px] font-semibold px-2 py-1 rounded border disabled:cursor-default"
                        style={{
                          borderColor: p.valor === v ? ESTADO_PASO[v].color : COLORS.line,
                          background: p.valor === v ? `${ESTADO_PASO[v].color}18` : "white",
                          color: p.valor === v ? ESTADO_PASO[v].color : COLORS.slate,
                          opacity: readOnly && p.valor !== v ? 0.35 : 1,
                        }}>
                        {ESTADO_PASO[v].label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>

      {!readOnly && av.pendientes > 0 && (
        <p className="text-[10px] mt-1.5" style={cSlate}>
          Quedan {av.pendientes} paso{av.pendientes === 1 ? "" : "s"} por registrar.
        </p>
      )}
    </div>
  );
}

/* ============================================================================
   REPROGRAMACIÓN CON BITÁCORA
   Mover una actividad de fecha nunca sobrescribe el dato anterior: cada
   cambio queda registrado con motivo, autor y sello de tiempo, de modo que
   la orden cuenta su propia historia (por qué se atrasó y quién lo decidió).
   ========================================================================= */

function FormReprogramar({ item, data, usuario, onConfirm, onClose }) {
  // Sale de espera: queda Programada en la nueva fecha, salvo que se marque que sigue detenida
  const enEspera = item.estado === "espera";
  const [fecha, setFecha] = useState(enEspera && (item.fechaProgramada || "") < fmtDate(new Date()) ? fmtDate(new Date()) : item.fechaProgramada || fmtDate(new Date()));
  const [motivo, setMotivo] = useState("");
  const [detalle, setDetalle] = useState("");
  const [dejarEnEspera, setDejarEnEspera] = useState(item.estado === "en_proceso");
  const [momento, setMomento] = useState(null);   // fecha y hora del registro (null = ahora)
  const minimo = item.tipo === "correctivo" && item.fecha ? `${item.fecha} ${item.hora || "00:00"}` : item.createdAt ? `${item.createdAt} 00:00` : "";
  const momentoBien = momentoOk(momento, minimo);

  const cambiaFecha = fecha !== item.fechaProgramada;
  // Mover la actividad hacia atrás es adelantarla: se sugiere ese motivo
  const seAdelanta = cambiaFecha && item.fechaProgramada && fecha < item.fechaProgramada;
  const sinCambio = enEspera ? !fecha || (!dejarEnEspera && fecha < fmtDate(new Date())) || (dejarEnEspera && !cambiaFecha) : !cambiaFecha && !dejarEnEspera;
  const estadoFinal = dejarEnEspera ? "espera" : enEspera ? "programada" : item.estado;
  // Al salir de espera se sugiere el motivo según por qué estaba detenida
  const sugerido = !enEspera ? MOTIVOS_REPROG[1] : { cliente: "Solicitud del cliente", material: MOTIVOS_REPROG[1], "material listo": MOTIVOS_REPROG[1], acceso: "Sin acceso al área", personal: "Falta de personal o herramienta" }[item.motivoEspera] || "Otro";
  const motivoFinal = motivo || (seAdelanta ? MOTIVOS_REPROG[0] : sugerido);

  useEffect(() => {
    if (seAdelanta) { setMotivo(MOTIVOS_REPROG[0]); setDejarEnEspera(false); }
    else if (motivo === MOTIVOS_REPROG[0]) setMotivo("");
  }, [seAdelanta]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="space-y-3">
      <div className="rounded-md p-3" style={{ background: COLORS.cream }}>
        <div className="flex items-center gap-1.5 mb-1">
          <TipoChip tipo={item.tipo} />
          <span className="text-[10px] font-bold" style={cChar}>{item.codigo}</span>
          <EstadoChip estado={item.estado} />
        </div>
        <p className="text-sm font-semibold" style={cChar}>{item.tarea}</p>
        <p className="text-xs" style={cSlate}>{ubicacionTexto(data.sedes, item)}</p>
        <p className="text-xs mt-1.5" style={cSlate}>
          Fecha actual: <span className="font-semibold" style={cChar}>{item.fechaProgramada || "sin programar"}</span>
        </p>
      </div>

      <Field label="Nueva fecha programada">
        <input type="date" value={fecha} onChange={(e) => setFecha(e.target.value)}
          className="w-full border rounded-md px-2 py-2 text-sm" style={inputStyle} />
      </Field>

      <Field label="Motivo del cambio" hint="Queda en la bitácora de la orden.">
        <select value={motivoFinal} onChange={(e) => setMotivo(e.target.value)}
          className="w-full border rounded-md px-2 py-2 text-sm" style={inputStyle}>
          {MOTIVOS_REPROG.map((m) => <option key={m} value={m}>{m}</option>)}
        </select>
      </Field>

      {seAdelanta && (
        <p className="text-[11px] rounded-md p-2.5" style={{ background: `${COLORS.verde}12`, color: COLORS.charcoal }}>
          La nueva fecha es anterior a la actual: la actividad se <b>adelanta</b>.
        </p>
      )}

      <Field label="Detalle" hint="Qué repuesto falta, con quién se gestiona, etc.">
        <textarea value={detalle} onChange={(e) => setDetalle(e.target.value)} rows={2}
          placeholder="Ej. Falta magnetrón del microondas, se pidió cotización a proveedor."
          className={`${inputCls} resize-none`} style={inputStyle} />
      </Field>

      <MomentoRegistro valor={momento} onChange={setMomento} minimo={minimo} />

      {!seAdelanta && (
      <button onClick={() => setDejarEnEspera(!dejarEnEspera)}
        className="w-full flex items-start gap-2 text-left border rounded-md p-2.5"
        style={{ borderColor: dejarEnEspera ? "#3B6EA5" : COLORS.line, background: dejarEnEspera ? "#3B6EA512" : "white" }}>
        <span className="w-4 h-4 rounded border flex items-center justify-center shrink-0 mt-0.5"
          style={{ borderColor: dejarEnEspera ? "#3B6EA5" : COLORS.line, background: dejarEnEspera ? "#3B6EA5" : "white" }}>
          {dejarEnEspera && <CheckCircle2 size={11} color="white" />}
        </span>
        <span>
          <span className="text-xs font-semibold block" style={cChar}>{enEspera ? "Sigue en espera" : "Marcar como “En espera”"}</span>
          <span className="text-[10px]" style={cSlate}>
            El trabajo está detenido por una causa externa. Deja de contar como tiempo de ejecución activo
            y se distingue de lo que sí se está atendiendo.
          </span>
        </span>
      </button>
      )}

      <button disabled={sinCambio || !momentoBien}
        onClick={() => {
          onConfirm({
            momento: momento || undefined,
            fechaProgramada: fecha,
            estado: estadoFinal,
            registro: {
              id: uid("rep"),
              fechaAnterior: item.fechaProgramada || "",
              fechaNueva: fecha,
              estadoAnterior: item.estado,
              estadoNuevo: estadoFinal,
              motivo: motivoFinal, detalle: detalle.trim(),
              usuarioId: usuario?.id || "",
              sello: momento ? `${momento.fecha} · ${momento.hora}` : `${fmtDate(new Date())} · ${fmtHora(new Date())}`,
            },
          });
          onClose();
        }}
        className="w-full py-2.5 rounded-md font-semibold text-sm text-white disabled:opacity-40"
        style={{ background: COLORS.orange }}>
        Reprogramar y registrar
      </button>
      {sinCambio && (
        <p className="text-[10px] text-center" style={cSlate}>{enEspera ? "Elige una fecha de hoy en adelante (si sigue en espera, una distinta a la actual)." : "Cambia la fecha o márcala en espera para registrar el movimiento."}</p>
      )}
    </div>
  );
}

/* ============================================================================
   CAMBIOS DE LA ORDEN
   Los cambios de estado, responsable, fechas y costos se guardan en el log de
   la orden y se anotan en la bitácora, que es lo que se ve en pantalla.
   ========================================================================= */

const CAMPOS_SEGUIDOS = {
  estado: "Estado",
  tecnicoId: "Responsable",
  fechaProgramada: "Fecha programada",
  fechaCompletada: "Fecha de cierre",
  materialesEstado: "Materiales",
  duracionValor: "Tiempo estimado",
  proveedor: "Proveedor",
  presupuestoAprobado: "Valor aprobado",
};

/* Compara lo guardado con lo que llega y devuelve los movimientos con sentido
   operativo. No registra cada tecla, solo cambios que alguien podría auditar. */
function diffCambios(antes, patch, usuarios) {
  const legible = (campo, v) => {
    if (v === "" || v == null) return "—";
    if (campo === "estado") return ESTADOS[v]?.label || v;
    if (campo === "materialesEstado") return MAT_ESTADO[v]?.label || v;
    if (campo === "tecnicoId") return usuarioNombre(usuarios, v);
    if (campo === "presupuestoAprobado") return money(v);
    if (/^\d{4}-\d{2}-\d{2}$/.test(String(v))) return fmtDMY(String(v));
    return String(v);
  };
  return Object.keys(patch || {})
    .filter((k) => CAMPOS_SEGUIDOS[k] && String(antes?.[k] ?? "") !== String(patch[k] ?? ""))
    .map((k) => ({
      campo: CAMPOS_SEGUIDOS[k],
      antes: legible(k, antes?.[k]),
      despues: legible(k, patch[k]),
    }));
}

/* ---- Registro de la orden (campo observaciones) ----
   observaciones guarda un registro que solo crece, una línea por anotación:
     "dd/mm/aaaa hh:mm · Autor · [Etiqueta] texto"
   Las líneas automáticas (creación, activación, cambios de estado, fechas,
   responsable, paso a servicio) y los comentarios del técnico van en el mismo
   texto, así que la base no cambia. Lo escrito antes de este formato se
   muestra como "Observación anterior". La etiqueta permite luego extraer, por
   ejemplo, todo lo marcado como [Requiere material] en el mes. */
const ETIQUETAS_REGISTRO = {
  inicio: { label: "Inicio", color: COLORS.orange },
  avance: { label: "Avance", color: COLORS.slate },
  continua: { label: "Reprogramada", color: "#3B6EA5" },
  paliativa: { label: "Reparación paliativa", color: COLORS.ambar },
  material: { label: "Planificar", color: COLORS.orange },
  larga: { label: "Tarea larga", color: "#3B6EA5" },
  servicio: { label: "Requiere servicio", color: "#7B5EA7" },
  espera: { label: "En espera", color: COLORS.ambar },
  resolucion: { label: "Resolución", color: COLORS.verde },
  finalizada: { label: "Finalizada", color: COLORS.verde },
  compra: { label: "Compra", color: "#3B6EA5" },
  consumo: { label: "Material usado", color: COLORS.verde },
  correccion: { label: "Corrección", color: COLORS.rojo },
  infra: { label: "Infraestructura", color: "#7B5EA7" },
};
// "Requiere material" es el nombre anterior de Planificar (líneas ya guardadas)
const etiquetaDe = (label) => Object.values(ETIQUETAS_REGISTRO).find((e) => e.label === label)
  || (label === "Requiere material" ? ETIQUETAS_REGISTRO.material : undefined);
/* momento { fecha: "AAAA-MM-DD", hora: "HH:MM" }: cuándo ocurrió de verdad lo que se anota
   (por defecto, ahora). Así la bitácora sigue la línea de tiempo real aunque se llene después. */
function lineaRegistro(autor, texto, etiqueta, momento, minutos) {
  const cuando = momento?.fecha ? new Date(`${momento.fecha}T${momento.hora || "00:00"}:00`) : new Date();
  const [y, m, d] = fmtDate(cuando).split("-");
  const tag = etiqueta ? `[${ETIQUETAS_REGISTRO[etiqueta]?.label || etiqueta}] ` : "";
  const tiempo = Number(minutos) > 0 ? `(${Math.round(Number(minutos))} min) ` : "";
  return `${d}/${m}/${y} ${fmtHora(cuando)} · ${autor || "Sistema"} · ${tag}${tiempo}${String(texto || "").replace(/\s*\n+\s*/g, " ").trim()}`;
}
/* Tiempo trabajado: lo anota el técnico en cada avance o cierre, entre paréntesis al inicio del texto
   de la línea de la bitácora ("(45 min) ..."). El total de la orden es la suma de sus líneas. */
const RE_MINUTOS = /^\((\d+) min\) ?/;
const minutosTrabajadosDe = (item) => leerRegistro(item?.observaciones).reduce((a, e) => a + (e.minutos || 0), 0);
function fmtMin(min) {
  const m = Math.round(Number(min) || 0);
  if (m <= 0) return "—";
  if (m < 60) return `${m} min`;
  return `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ""}`;
}
/* Programar con una fecha que ya pasó no es un hecho de hoy: en la línea de tiempo cuenta la fecha programada. */
const momentoDeProgramacion = (fecha) => (fecha && fecha < fmtDate(new Date()) ? { fecha, hora: "00:00" } : undefined);
// Clave ordenable de una anotación "DD/MM/AAAA HH:MM" (las anteriores al registro, sin fecha, van primero)
const claveRegistro = (e) => (/^\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}$/.test(e.fecha || "")
  ? `${e.fecha.slice(6, 10)}-${e.fecha.slice(3, 5)}-${e.fecha.slice(0, 2)} ${e.fecha.slice(11)}` : "");
/* Lo que se hizo para resolver la orden ya no es un campo aparte: sale de la última anotación de cierre de la bitácora. */
function resolucionDe(item) {
  const cierre = leerRegistro(item?.observaciones).filter((e) => ["Finalizada", "Reparación paliativa", "Resolución"].includes(e.etiqueta));
  return cierre.length ? cierre[cierre.length - 1].texto : (item?.resolucion || "");
}
const conRegistro = (obs, lineas) => [String(obs || "").trim(), ...lineas].filter(Boolean).join("\n");
const RE_LINEA_REGISTRO = /^(\d{2}\/\d{2}\/\d{4} \d{2}:\d{2}) · (.+?) · (?:\[([^\]]+)\] )?(.*)$/;
function leerRegistro(obs) {
  const entradas = [];
  String(obs || "").split("\n").forEach((l) => {
    if (!l.trim()) return;
    const m = l.match(RE_LINEA_REGISTRO);
    if (m) {
      const t = m[4].match(RE_MINUTOS);
      entradas.push({ fecha: m[1], autor: m[2], etiqueta: m[3] || "", texto: t ? m[4].slice(t[0].length) : m[4], minutos: t ? Number(t[1]) : 0 });
      return;
    }
    // Texto libre de antes del registro: se agrupa en una sola entrada
    const ult = entradas[entradas.length - 1];
    if (ult?.anterior) ult.texto += `\n${l}`;
    else entradas.push({ fecha: "", autor: "", etiqueta: "", texto: l, anterior: true });
  });
  return entradas;
}

/* Movimientos de material y de servicios (planificar, comprar, quitar, cambiar cantidad) anotados antes en la
   bitácora: siguen guardados, pero no se muestran. Lo pedido se ve en Materiales y Servicios, y lo usado en la
   línea de cierre. */
const RE_MOVIMIENTO = /^(Cantidad de .+ → |Material quitado: |Material usado ajustado: |Servicio requerido \(|Servicio quitado \()/;
const esMovimiento = (e) => !e.anterior && (["Planificar", "Requiere material", "Compra"].includes(e.etiqueta)
  || (["Corrección", "Requiere servicio"].includes(e.etiqueta) && RE_MOVIMIENTO.test(e.texto)));
const registroVisible = (obs) => textoRegistro(leerRegistro(obs).filter((e) => !esMovimiento(e)));

/* Si cambia la fecha del reporte, la línea "Solicitud creada" se mueve con ella para que la línea de tiempo coincida. */
const moverCreacion = (obs, fecha, hora) => textoRegistro(leerRegistro(obs).map((x) => (!x.anterior && /^Solicitud creada/.test(x.texto)
  ? { ...x, fecha: `${fecha.slice(8, 10)}/${fecha.slice(5, 7)}/${fecha.slice(0, 4)} ${hora}` } : x)));

/* Alta de una novedad: cuándo ocurrió (por defecto, ahora) y su primera línea de la bitácora. */
function altaNovedad(form, user, usuarios) {
  const ahora = ahoraMomento();
  const { fecha, hora } = form.momento || ahora;
  const base = form.solicitanteId && form.solicitanteId !== user?.id
    ? `Solicitud creada a nombre de ${usuarioNombre(usuarios, form.solicitanteId)}` : "Solicitud creada";
  return { fecha, hora, observaciones: lineaRegistro(user?.nombre,
    form.momento ? `${base} (registrada el ${fmtDMY(ahora.fecha)} ${ahora.hora})` : base, undefined, form.momento) };
}

/* Vuelve a armar el texto del registro a partir de sus entradas. */
function textoRegistro(entradas) {
  return entradas.map((e) => (e.anterior ? e.texto
    : `${e.fecha} · ${e.autor} · ${e.etiqueta ? `[${e.etiqueta}] ` : ""}${e.minutos > 0 ? `(${Math.round(e.minutos)} min) ` : ""}${String(e.texto || "").replace(/\s*\n+\s*/g, " ").trim()}`)).join("\n");
}

/* Material pedido en la orden ("Requiere material"), cada pedido con su
   estado. Aquí se corrige la cantidad o se quita; los movimientos no van a
   la bitácora. */
const pedidosVigentes = (item) => (item?.necesidades || []).filter((n) => n.estado !== "cancelado" && !n.noRequerido);
/* Consumo de bodega que corresponde a un pedido (los antiguos no guardaban el enlace: se busca el mismo artículo y cantidad). */
const consumoDeNecesidad = (item, n) => (!n.consumido ? undefined
  : (item.consumos || []).find((c) => c.necId === n.id)
    || (item.consumos || []).find((c) => !c.necId && c.stockId === n.stockId && Number(c.cantidad) === Number(n.cantidad)));
function PedidosOrden({ item, acciones, supervisor }) {
  const [anulando, setAnulando] = useState(null);
  const pedidos = pedidosVigentes(item);   // lo quitado no se muestra
  if (!pedidos.length) return null;
  /* Mientras la orden no esté finalizada, el técnico y el supervisor corrigen la cantidad o quitan cualquier material:
     lo ya descontado vuelve a la bodega y lo comprado se queda en ella. Finalizada, solo el supervisor quita lo que
     quedó sin usar. */
  const abierta = item.estado !== "completada";
  const consumoDe = (n) => consumoDeNecesidad(item, n);
  const editable = (n) => abierta && (!n.consumido || !!consumoDe(n));
  const puedeAnular = (n) => (abierta ? editable(n) : supervisor && ["pendiente", "comprado", "por_usar"].includes(n.estado) && !n.consumido);
  const cambiarCantidad = async (n, v) => {
    const nueva = Number(String(v).replace(",", "."));
    if (!(nueva > 0) || nueva === Number(n.cantidad)) return;
    if (n.consumido) return acciones.cambiarCantidadUsada(item, n, nueva, consumoDe(n).id);
    await acciones.updateActividad(item, {}, { mapNecesidades: (x) => (x.id === n.id ? { ...x, cantidad: nueva } : x) });
  };
  const consecuencia = (n) => (n.consumido ? "Vuelve a la bodega de la sede."
    : n.estado === "comprado" ? "Ya se compró: pasa a bodega."
    : n.estado === "entregado" ? "Se queda en la bodega de la sede."
    : n.estado === "por_usar" ? "Deja de estar reservado en la bodega de la sede." : "Sale de Pendientes de compra.");
  const anular = async (n) => {
    setAnulando(null);
    if (n.consumido) return acciones.devolverStock(item, consumoDe(n));
    const ahora = new Date();
    const quedan = pedidos.some((x) => x.id !== n.id && ["pendiente", "comprado"].includes(x.estado) && !x.noRequerido);
    const patch = item.estado === "espera" && item.motivoEspera === "material" && !quedan ? { motivoEspera: "material listo" } : {};
    await acciones.updateActividad(item, patch, {
      mapNecesidades: (x) => (x.id !== n.id ? x : ["pendiente", "por_usar"].includes(x.estado)
        ? { ...x, estado: "cancelado", noRequerido: true, fechaEstado: fmtDate(ahora), horaEstado: fmtHora(ahora), actualizadoPor: acciones.usuario?.id || "" }
        : { ...x, noRequerido: true }),
    });
  };
  return (
    <div className="border rounded-md bg-white text-left" style={{ borderColor: COLORS.line }}>
      {pedidos.map((n, k) => {
        const e = n.consumido ? ESTADOS_NECESIDAD.usado : ESTADOS_NECESIDAD[n.estado] || ESTADOS_NECESIDAD.pendiente;
        return (
          <div key={n.id} style={{ borderTop: k ? `1px solid ${COLORS.line}` : "none" }}>
            <div className="flex items-center gap-1.5 px-2 py-1.5 text-[11px]">
              <span className="flex-1 min-w-0 break-words" style={cChar}>
                <b>{n.nombre}</b> × {editable(n)
                  ? <CampoVivo type="number" min="0" step="any" inputMode="decimal" value={n.cantidad} onCommit={(v) => cambiarCantidad(n, v)}
                      className="w-14 border rounded px-1.5 py-0.5 text-[11px] bg-white mx-0.5" style={inputStyle} />
                  : n.cantidad} {n.unidad || "u"}
                <span className="text-[10px]" style={cSlate}> · {String(n.fecha || "").split("-").reverse().join("/")} {n.hora || ""}</span>
              </span>
              <Chip color={e.color}>{e.label}</Chip>
              {puedeAnular(n) && anulando !== n.id && (
                <button type="button" onClick={() => setAnulando(n.id)} className="shrink-0 text-[10px] font-semibold" style={{ color: COLORS.rojo }}>Quitar</button>
              )}
            </div>
            {anulando === n.id && (
              <div className="mx-2 mb-1.5 px-2 py-1.5 rounded-md text-[11px]" style={{ background: `${COLORS.rojo}0D` }}>
                <p style={{ color: COLORS.rojo }}><b>¿Quitar «{n.nombre}» de la orden?</b> {consecuencia(n)}</p>
                <div className="flex gap-3 mt-1 font-semibold">
                  <button type="button" onClick={() => anular(n)} style={{ color: COLORS.rojo }}>Sí, quitar</button>
                  <button type="button" onClick={() => setAnulando(null)} style={cSlate}>No</button>
                </div>
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

/* Materiales de la orden: siempre en la misma zona, igual que los servicios.
   Se agregan desde Planificar o con la orden abierta; la orden no cambia de
   estado (el estado y las observaciones van en la bitácora). */
function MaterialesOrden({ item, data, acciones, supervisor }) {
  const [agregando, setAgregando] = useState(false);
  const cerrada = item.estado === "completada";
  return (
    <div className="space-y-1.5 text-left">
      {pedidosVigentes(item).length > 0
        ? <PedidosOrden item={item} acciones={acciones} supervisor={supervisor} />
        : <p className="text-[11px]" style={cSlate}>Sin materiales planificados.</p>}
      {!cerrada && (agregando ? (
        <div className="space-y-1.5">
          <RegistrarAvance item={item} data={data} acciones={acciones} supervisor={supervisor} soloPlanificar
            stock={(data.stock || []).filter((x) => x.sedeId === item.sedeId)} onFinalizada={() => setAgregando(false)} />
          <button type="button" onClick={() => setAgregando(false)} className="text-[11px] font-semibold" style={cSlate}>Cancelar</button>
        </div>
      ) : (
        <button type="button" onClick={() => setAgregando(true)} className="text-[11px] font-semibold px-2.5 py-1.5 rounded-md border bg-white"
          style={{ borderColor: COLORS.orange, color: COLORS.orange }}>+ Agregar material</button>
      ))}
    </div>
  );
}

/* ---- Servicios externos como líneas de la orden ----
   Un servicio ya no abre otra orden: es una línea de la misma, como un
   material. Cada línea lleva tipo, detalle, unidad, cantidad y costo (lo
   pone el supervisor) y sigue su propio estado: por valorar → lista para
   proforma → en proforma → aprobada → ejecutada (o rechazada). */
const TIPOS_SERVICIO = ["Obra Civil", "Eléctrico/Electrónico", "Cerrajería", "Generadores", "HVAC", "Limpieza Especial", "Vidriería", "Especialidades"];
const lineasDe = (o) => o?.serviciosReq || [];
/* Estado de una línea. "Ejecutado" no se marca a mano: se confirma al finalizar la orden. */
const estadoLinea = (o, l) => l.estado;
const ORDEN_ESTADO_LINEA = ["por_valorar", "por_proformar", "en_proforma", "aprobada", "ejecutado", "rechazada"];
const totalLinea = (l) => (l.costo === null || l.costo === undefined || l.costo === "" ? 0 : (Number(l.cantidad) || 1) * (Number(l.costo) || 0));
const ESTADOS_LINEA_EDITABLES = ["por_valorar", "por_proformar", "rechazada"];
const TIPO_SERVICIO_COLOR = "#3B6EA5";
// Valor de los servicios de una orden: cuenta desde que se valora (lo rechazado no suma)
const valorLineas = (o) => lineasDe(o).filter((l) => l.estado !== "rechazada").reduce((a, l) => a + totalLinea(l), 0);

function ServiciosOrden({ item, data, acciones, supervisor }) {
  const [agregando, setAgregando] = useState(false);
  const [quitando, setQuitando] = useState(null);
  const vacio = { origen: "", tipo: TIPOS_SERVICIO[0], detalle: "", unidad: "servicio", cantidad: "1" };
  const [f, setF] = useState(vacio);
  const lineas = lineasDe(item);
  const tarifario = data.catalogoServicios || [];
  const guardar = (nuevas) => acciones.updateActividad(item, { serviciosReq: nuevas }, { sinRegistro: true });
  const elegirOrigen = (id) => {
    const c = tarifario.find((x) => x.id === id);
    setF(c ? { ...f, origen: id, tipo: c.tipo, detalle: c.desc, unidad: c.unidad || "servicio" } : { ...f, origen: "" });
  };
  const agregar = async () => {
    const detalle = f.detalle.trim();
    if (!detalle) return;
    const c = tarifario.find((x) => x.id === f.origen);
    const costo = c && Number(c.costo) > 0 ? Number(c.costo) : null;   // del tarifario trae su valor; nuevo: lo pone el supervisor
    const linea = {
      id: uid("lin"), tipo: f.tipo, detalle, unidad: f.unidad.trim() || "servicio", cantidad: Number(f.cantidad) || 1,
      costo, estado: costo == null ? "por_valorar" : "por_proformar", tarifarioId: f.origen || "", proveedor: "",
      creadoPor: acciones.usuario?.id || "", creadoEn: fmtDate(new Date()),
    };
    await guardar([...lineas, linea]);
    setF(vacio); setAgregando(false);
  };
  const campo = "border rounded-md px-2 py-1.5 text-xs bg-white w-full";
  return (
    <div className="space-y-1.5 text-left">
      {lineas.length > 0 && (
        <div className="border rounded-md bg-white" style={{ borderColor: COLORS.line }}>
          {lineas.map((l, k) => {
            const e = ESTADOS[estadoLinea(item, l)] || ESTADOS.por_valorar;
            const yaDecidido = ["en_proforma", "aprobada"].includes(l.estado);
            const quitable = ESTADOS_LINEA_EDITABLES.includes(l.estado) || (supervisor && yaDecidido);
            return (
              <div key={l.id} style={{ borderTop: k ? `1px solid ${COLORS.line}` : "none" }}>
              <div className="flex items-start gap-1.5 px-2 py-1.5 text-[11px]">
                <span className="flex-1 min-w-0 break-words" style={l.estado === "rechazada" ? { ...cSlate, textDecoration: "line-through" } : cChar}>
                  <b>{l.tipo}</b> · {l.detalle}
                  <span className="text-[10px]" style={cSlate}> · {l.cantidad} {l.unidad}{l.proveedor ? ` · ${l.proveedor}` : ""}{l.migradoDe ? ` · de ${l.migradoDe}` : ""}</span>
                  {supervisor && l.costo != null && <b style={cOrange}> · {money(totalLinea(l))}</b>}
                  {l.estado === "rechazada" && l.motivoRechazo && <span className="block text-[10px]" style={{ color: COLORS.rojo }}>Rechazo: {l.motivoRechazo}</span>}
                </span>
                <Chip color={e.color}>{e.label}</Chip>
                {quitable && quitando !== l.id && (
                  <button type="button" className="text-[10px] font-semibold shrink-0" style={{ color: COLORS.rojo }} onClick={() => setQuitando(l.id)}>Quitar</button>
                )}
              </div>
              {quitando === l.id && (
                <div className="mx-2 mb-1.5 px-2 py-1.5 rounded-md text-[11px]" style={{ background: `${COLORS.rojo}0D` }}>
                  <p style={{ color: COLORS.rojo }}>
                    <b>¿Quitar este servicio de la orden?</b>{" "}
                    {yaDecidido
                      ? `Ya está ${l.estado === "aprobada" ? "aprobado" : "en una proforma"}: al quitarlo deja de contar en el valor de la orden y en las proformas. Hazlo solo si es un duplicado o se canceló.`
                      : "Sale de la lista de servicios por valorar y de las proformas."}
                  </p>
                  <div className="flex gap-3 mt-1 font-semibold">
                    <button type="button" style={{ color: COLORS.rojo }} onClick={() => { setQuitando(null); guardar(lineas.filter((x) => x.id !== l.id)); }}>Sí, quitar</button>
                    <button type="button" style={cSlate} onClick={() => setQuitando(null)}>No</button>
                  </div>
                </div>
              )}
              </div>
            );
          })}
        </div>
      )}
      {agregando ? (
        <div className="border rounded-md p-2 space-y-1.5 bg-white" style={{ borderColor: COLORS.line }}>
          <select value={f.origen} onChange={(e) => elegirOrigen(e.target.value)} className={campo} style={inputStyle}>
            <option value="">Servicio nuevo (no está en el tarifario)</option>
            {tarifario.map((c) => <option key={c.id} value={c.id}>{c.tipo} · {c.desc} ({c.unidad})</option>)}
          </select>
          <select value={f.tipo} onChange={(e) => setF({ ...f, tipo: e.target.value })} className={campo} style={inputStyle} disabled={!!f.origen}>
            {TIPOS_SERVICIO.map((t) => <option key={t}>{t}</option>)}
          </select>
          <textarea value={f.detalle} onChange={(e) => setF({ ...f, detalle: e.target.value })} rows={2} placeholder="Detalle del problema o de lo requerido"
            className={`${campo} resize-none`} style={inputStyle} />
          <div className="grid grid-cols-2 gap-1.5">
            <input type="number" min="1" step="any" value={f.cantidad} onChange={(e) => setF({ ...f, cantidad: e.target.value })} placeholder="Cantidad" className={campo} style={inputStyle} />
            <input value={f.unidad} onChange={(e) => setF({ ...f, unidad: e.target.value })} placeholder="Unidad (servicio, m², equipo…)" className={campo} style={inputStyle} />
          </div>
          <div className="flex gap-1.5">
            <button type="button" onClick={() => { setAgregando(false); setF(vacio); }} className="flex-1 py-1.5 rounded-md text-[11px] font-semibold border bg-white" style={{ borderColor: COLORS.line, color: COLORS.charcoal }}>Cancelar</button>
            <button type="button" disabled={!f.detalle.trim()} onClick={agregar} className="flex-1 py-1.5 rounded-md text-[11px] font-semibold text-white disabled:opacity-40" style={{ background: TIPO_SERVICIO_COLOR }}>Agregar servicio</button>
          </div>
        </div>
      ) : (
        <button type="button" onClick={() => setAgregando(true)} className="text-[11px] font-semibold px-2.5 py-1.5 rounded-md border bg-white"
          style={{ borderColor: TIPO_SERVICIO_COLOR, color: TIPO_SERVICIO_COLOR }}>+ Agregar servicio</button>
      )}
    </div>
  );
}

/* Registro de la orden en pantalla: una sola lista compacta, de lo más
   reciente a lo más antiguo, una línea por anotación. Con onEditar (el
   supervisor en modo corrección) cada línea se puede corregir o borrar. */
function RegistroOrden({ texto, vacio = "Sin anotaciones todavía.", alto = 200, onEditar }) {
  const [editando, setEditando] = useState(null);   // { i, texto, etiqueta }
  const [borrando, setBorrando] = useState(null);
  const [abierta, setAbierta] = useState(false);     // plegada muestra solo la última anotación
  const todas = leerRegistro(texto);
  // Línea de tiempo real: por fecha y hora de cada anotación (la más reciente arriba), no por el orden en que se escribieron
  const entradas = todas.map((e, i) => ({ ...e, i })).filter((e) => !esMovimiento(e))
    .sort((a, b) => (claveRegistro(b) < claveRegistro(a) ? -1 : claveRegistro(b) > claveRegistro(a) ? 1 : b.i - a.i));
  if (!entradas.length) return <p className="text-[11px] text-left" style={cSlate}>{vacio}</p>;
  const guardar = (nuevas) => { onEditar(textoRegistro(nuevas)); setEditando(null); setBorrando(null); };
  const icono = "p-0.5 shrink-0 opacity-60 hover:opacity-100";
  const completa = abierta || !!onEditar;
  return (
    <div className="border rounded-md bg-white text-left" style={{ borderColor: COLORS.line }}>
    {entradas.length > 1 && !onEditar && (
      <button type="button" onClick={() => setAbierta(!abierta)} aria-expanded={abierta}
        className="w-full flex items-center gap-1 px-2 py-1 text-[10px] font-semibold" style={{ color: COLORS.slate, borderBottom: `1px solid ${COLORS.line}` }}>
        {abierta ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
        {abierta ? "Mostrar solo lo último" : `Ver toda (${entradas.length})`}
      </button>
    )}
    <div className="overflow-y-auto" style={{ maxHeight: onEditar ? alto * 1.6 : abierta ? alto * 1.6 : alto }}>
      {(completa ? entradas : entradas.slice(0, 1)).map((e, k) => {
        const et = etiquetaDe(e.etiqueta);
        const borde = { borderTop: k ? `1px solid ${COLORS.line}` : "none" };
        if (editando?.i === e.i) {
          return (
            <div key={e.i} className="px-2 py-1.5 space-y-1" style={{ ...borde, background: COLORS.cream }}>
              <p className="text-[10px]" style={cSlate}>{e.anterior ? "Anterior" : `${e.fecha} · ${e.autor}`}</p>
              {!e.anterior && (
                <select value={editando.etiqueta} onChange={(ev) => setEditando({ ...editando, etiqueta: ev.target.value })}
                  className="w-full border rounded-md px-1.5 py-1 text-[11px] bg-white" style={inputStyle}>
                  <option value="">Sin etiqueta</option>
                  {Object.values(ETIQUETAS_REGISTRO).map((x) => <option key={x.label} value={x.label}>{x.label}</option>)}
                </select>
              )}
              {!e.anterior && editando.f && (
                <div className="flex items-center gap-1.5 text-[10px]" style={cSlate}>
                  Fecha y hora
                  <input type="date" value={editando.f} onChange={(ev) => setEditando({ ...editando, f: ev.target.value })}
                    className="border rounded-md px-1.5 py-1 text-[11px] bg-white" style={inputStyle} />
                  <input type="time" value={editando.h} onChange={(ev) => setEditando({ ...editando, h: ev.target.value })}
                    className="w-20 border rounded-md px-1.5 py-1 text-[11px] bg-white" style={inputStyle} />
                </div>
              )}
              <textarea autoFocus value={editando.texto} onChange={(ev) => setEditando({ ...editando, texto: ev.target.value })} rows={2}
                className={`${inputCls} resize-none bg-white text-xs`} style={inputStyle} />
              {!e.anterior && (
                <label className="flex items-center gap-1.5 text-[10px]" style={cSlate}>
                  Tiempo trabajado (min)
                  <input type="number" min="0" step="5" inputMode="numeric" value={editando.minutos}
                    onChange={(ev) => setEditando({ ...editando, minutos: ev.target.value })}
                    className="w-20 border rounded-md px-1.5 py-1 text-[11px] bg-white" style={inputStyle} />
                </label>
              )}
              <div className="flex gap-1.5">
                <button type="button" onClick={() => setEditando(null)} className="flex-1 py-1 rounded-md text-[11px] font-semibold border bg-white"
                  style={{ borderColor: COLORS.line, color: COLORS.charcoal }}>Cancelar</button>
                <button type="button" disabled={!editando.texto.trim()}
                  onClick={() => guardar(todas.map((x, j) => (j === e.i ? { ...x, ...(editando.f && editando.h ? { fecha: `${editando.f.slice(8, 10)}/${editando.f.slice(5, 7)}/${editando.f.slice(0, 4)} ${editando.h}` } : {}), texto: editando.texto.trim(), etiqueta: editando.etiqueta, minutos: Math.max(0, Math.round(Number(editando.minutos) || 0)) } : x)))}
                  className="flex-1 py-1 rounded-md text-[11px] font-semibold text-white disabled:opacity-40" style={{ background: COLORS.charcoal }}>
                  Guardar corrección
                </button>
              </div>
            </div>
          );
        }
        return (
          <div key={e.i} className="flex items-start gap-1 px-2 py-1" style={borde}>
            <p className="flex-1 min-w-0 text-[11px] leading-snug break-words whitespace-pre-wrap" style={cChar}>
              <span style={cSlate}>{e.anterior ? "Anterior" : `${e.fecha.slice(0, 5)} ${e.fecha.slice(11)} · ${e.autor.split(" ")[0]}`} · </span>
              {e.etiqueta && <b style={{ color: et?.color || COLORS.slate }}>[{e.etiqueta}] </b>}
              {e.minutos > 0 && <span className="font-semibold" style={{ color: COLORS.verde }}>⏱ {fmtMin(e.minutos)} · </span>}
              {e.texto}
            </p>
            {onEditar && (borrando === e.i ? (
              <span className="flex items-center gap-1 shrink-0 text-[10px] font-semibold">
                <button type="button" onClick={() => guardar(todas.filter((_, j) => j !== e.i))} style={{ color: COLORS.rojo }}>Borrar</button>
                <button type="button" onClick={() => setBorrando(null)} style={cSlate}>No</button>
              </span>
            ) : (
              <>
                <button type="button" title="Corregir" className={icono}
                  onClick={() => { setBorrando(null); setEditando({ i: e.i, texto: e.texto, etiqueta: e.etiqueta || "", minutos: e.minutos ? String(e.minutos) : "",
                    ...(e.fecha ? { f: `${e.fecha.slice(6, 10)}-${e.fecha.slice(3, 5)}-${e.fecha.slice(0, 2)}`, h: e.fecha.slice(11) } : {}) }); }}>
                  <Pencil size={11} color={COLORS.slate} />
                </button>
                <button type="button" title="Borrar" className={icono} onClick={() => { setEditando(null); setBorrando(e.i); }}>
                  <Trash2 size={11} color={COLORS.slate} />
                </button>
              </>
            ))}
          </div>
        );
      })}
    </div>
    </div>
  );
}

/* Registro en los PDF: en orden cronológico, una línea por anotación. */
/* Secciones que se pueden elegir al descargar PDF o Excel */
const SECCIONES_TODAS = { bitacora: true, materiales: true, checklist: true, fotos: true };
const SECCIONES_REPORTE = [
  { id: "bitacora", label: "Bitácora de trabajos", pdf: true, csv: true },
  { id: "materiales", label: "Materiales y servicios", pdf: true, csv: true },
  { id: "checklist", label: "Checklist / procedimiento", pdf: true, csv: true },
  { id: "fotos", label: "Fotos", pdf: true, csv: false },
];
/* Elige qué incluir al descargar. Lo elegido se recuerda en este navegador. */
function ModalDescarga({ formato, titulo, onConfirm, onClose, contar }) {
  const llave = `descarga-secciones:${formato}`;
  const [sel, setSel] = useState(() => {
    try { return { ...SECCIONES_TODAS, omitirVacias: false, ...(JSON.parse(localStorage.getItem(llave) || "null") || {}) }; } catch { return { ...SECCIONES_TODAS, omitirVacias: false }; }
  });
  const opciones = SECCIONES_REPORTE.filter((x) => x[formato]);
  const marcar = (id) => setSel((p) => ({ ...p, [id]: !p[id] }));
  const confirmar = () => {
    try { localStorage.setItem(llave, JSON.stringify(sel)); } catch { /* sin almacenamiento: no se recuerda */ }
    onConfirm(sel);
  };
  return (
    <Modal title={titulo} onClose={onClose}>
      <div className="space-y-3 text-left">
        <p className="text-xs" style={cSlate}>Elige qué incluir ({contar} actividad{contar === 1 ? "" : "es"}).</p>
        <div className="space-y-1.5">
          {opciones.map((x) => (
            <label key={x.id} className="flex items-center gap-2 text-sm cursor-pointer" style={cChar}>
              <input type="checkbox" checked={!!sel[x.id]} onChange={() => marcar(x.id)} /> {x.label}
            </label>
          ))}
        </div>
        <label className="flex items-start gap-2 text-xs cursor-pointer border-t pt-2" style={{ ...cChar, borderColor: COLORS.line }}>
          <input type="checkbox" className="mt-0.5" checked={!!sel.omitirVacias} onChange={() => marcar("omitirVacias")} />
          <span>Omitir lo que no tenga contenido (sin bitácora, sin materiales o sin checklist no se muestra)</span>
        </label>
        <button type="button" onClick={confirmar} className="w-full py-2.5 rounded-md font-semibold text-sm text-white flex items-center justify-center gap-2"
          style={{ background: COLORS.orange }}>
          <Download size={14} /> Descargar
        </button>
      </div>
    </Modal>
  );
}
const REG_CSS = `.reg{width:100%;border-collapse:collapse;font-size:6.6pt;line-height:1.3;margin-top:0}
.reg tr{background:none!important}
.reg td{padding:1px 3px;border-bottom:1px solid #EFEDE8;vertical-align:top}
.reg .reg-f{width:1%;color:#8D939B;font-size:6.2pt;white-space:nowrap}`;
function registroHTML(texto, esc, sinTiempo = false) {
  const entradas = leerRegistro(texto).filter((e) => !esMovimiento(e)).map((e, i) => ({ ...e, i }))
    .sort((a, b) => (claveRegistro(a) < claveRegistro(b) ? -1 : claveRegistro(a) > claveRegistro(b) ? 1 : a.i - b.i));
  if (!entradas.length) return "";
  return `<table class="reg">${entradas.map((e) => `<tr><td class="reg-f">${e.anterior ? "Anterior" : `${esc(`${e.fecha.slice(0, 6)}${e.fecha.slice(8)}`)} · ${esc(String(e.autor).split(" ")[0])}`}</td><td>${e.etiqueta ? `<b>[${esc(e.etiqueta)}]</b> ` : ""}${e.minutos > 0 && !sinTiempo ? `⏱ ${fmtMin(e.minutos)} · ` : ""}${esc(e.texto).replace(/\n/g, "<br>")}</td></tr>`).join("")}</table>`;
}

/* Lista de materiales que hacen falta: del kardex (aunque no haya
   existencias) o escritos a mano si no están, cada uno con cantidad y unidad. */
function ListaMateriales({ materiales = [], onChange, stock = [], textoBoton, pedidosDe }) {
  const setMat = (i, p) => onChange(materiales.map((m, j) => (j === i ? { ...m, ...p } : m)));
  const agregar = (m) => onChange([...materiales, { cantidad: "1", ...m }]);
  const origen = (m) => (m.stockId ? "Del kardex" : m.kardex ? "Del kardex (sin registro en esta sede)" : "No está en el kardex");
  return (
        <div className="rounded-md p-2 space-y-1.5" style={{ background: COLORS.cream }}>
          {materiales.map((m, i) => (
            <div key={i} className="flex items-center gap-1.5">
              <div className="flex-1 min-w-0 text-left">
                <p className="text-xs font-semibold break-words" style={cChar}>{m.nombre}</p>
                <p className="text-[10px]" style={{ color: m.stockId || m.kardex ? COLORS.slate : COLORS.orange }}>
                  {origen(m)}
                </p>
                {pedidosDe?.(m.nombre) && (
                  <p className="text-[10px] font-semibold" style={{ color: COLORS.ambar }}>{pedidosDe(m.nombre)}</p>
                )}
                {m.disp !== undefined && (() => {
                  const q = cantNum(m.cantidad || 1) || 1;
                  const usar = Math.min(q, Math.max(0, Number(m.disp) || 0));
                  const comprar = Math.round((q - usar) * 1000) / 1000;
                  return (
                    <p className="text-[10px] font-semibold">
                      {usar > 0 && <span style={{ color: "#2E7D5B" }}>{usar} de bodega</span>}
                      {usar > 0 && comprar > 0 && <span style={cSlate}> · </span>}
                      {comprar > 0 && <span style={{ color: COLORS.orange }}>{comprar} a comprar</span>}
                    </p>
                  );
                })()}
              </div>
              <input type="text" inputMode="decimal" value={m.cantidad} placeholder="Cant."
                onChange={(e) => setMat(i, { cantidad: e.target.value.replace(/[^0-9.,]/g, "") })}
                className="w-14 border rounded-md px-1.5 py-1.5 text-xs outline-none bg-white" style={inputStyle} />
              <input type="text" value={m.unidad} placeholder="u" disabled={!!m.stockId}
                onChange={(e) => setMat(i, { unidad: e.target.value })}
                className="w-14 border rounded-md px-1.5 py-1.5 text-xs outline-none bg-white disabled:opacity-60" style={inputStyle} />
              <button type="button" onClick={() => onChange(materiales.filter((_, j) => j !== i))} className="p-1" title="Quitar">
                <X size={13} color={COLORS.slate} />
              </button>
            </div>
          ))}
          <SelectorArticulo articulos={stock} value=""
            textoBoton={materiales.length ? "Agregar otro material…" : textoBoton || "Buscar en el kardex o escribir el material…"}
            onChange={(id) => {
              const a = stock.find((x) => x.id === id);
              if (a) agregar({ stockId: a.stockId !== undefined ? a.stockId : a.id, kardex: !!a.kardex, nombre: a.nombre, unidad: a.unidad || "u", ...(a.disp !== undefined ? { disp: a.disp } : {}) });
            }}
            onNuevo={(nombre) => agregar({ nombre, unidad: "u" })} />
        </div>
  );
}

/* Consumo de bodega: el técnico registra lo que realmente usó en un preventivo.
   No pasa por aprobación — el valor entra directo al presupuesto de la sede.
   Si el artículo no está en el catálogo, o la bodega está vacía, se puede dar
   de alta aquí mismo: lo importante es no bloquear el registro de lo usado. */
/* Búsqueda de artículos sin distinguir mayúsculas ni tildes: "valvula"
   encuentra "Válvula". Cada palabra escrita debe aparecer en el nombre, en
   cualquier orden ("led foco" encuentra "Foco LED 18W"). */
const sinTildes = (t) => String(t || "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const coincideArticulo = (nombre, q) => {
  const n = sinTildes(nombre);
  return sinTildes(q).split(/\s+/).filter(Boolean).every((w) => n.includes(w));
};

/* Desplegable de artículos con buscador integrado. La lista se abre debajo,
   dentro del mismo flujo (no flotante), para que en el celular y dentro de
   los modales nunca quede cortada; los nombres largos se ven completos. */
function SelectorArticulo({ articulos, value, onChange, onNuevo, textoBoton }) {
  const [abierto, setAbierto] = useState(false);
  const [q, setQ] = useState("");
  const [activo, setActivo] = useState(0);
  const caja = useRef(null);
  const lista = useRef(null);
  const sel = articulos.find((x) => x.id === value);
  const filtrados = articulos
    .filter((x) => coincideArticulo(`${x.sku || ""} ${x.nombre}`, q))
    .sort((a, b) => a.nombre.localeCompare(b.nombre, "es"));

  // Cerrar al tocar fuera
  useEffect(() => {
    if (!abierto) return;
    const fuera = (e) => { if (caja.current && !caja.current.contains(e.target)) setAbierto(false); };
    document.addEventListener("pointerdown", fuera);
    return () => document.removeEventListener("pointerdown", fuera);
  }, [abierto]);

  // Mantener visible la opción marcada con el teclado
  useEffect(() => {
    lista.current?.children[activo]?.scrollIntoView({ block: "nearest" });
  }, [activo]);

  const elegir = (x) => { onChange(x.id); setAbierto(false); setQ(""); };
  const teclas = (e) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setActivo((i) => Math.min(i + 1, filtrados.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActivo((i) => Math.max(i - 1, 0)); }
    else if (e.key === "Enter") { e.preventDefault(); if (filtrados[activo]) elegir(filtrados[activo]); }
    else if (e.key === "Escape") { setAbierto(false); setQ(""); }
  };
  const existencia = (x) => x.cantidad > 0 ? `${x.cantidad} ${x.unidad} en bodega` : "Sin stock";

  return (
    <div ref={caja}>
      {!abierto ? (
        <button type="button" onClick={() => { setAbierto(true); setActivo(0); }}
          className="w-full flex items-start justify-between gap-2 border rounded-md px-2.5 py-2 text-left bg-white"
          style={inputStyle}>
          {sel ? (
            <span className="min-w-0">
              <span className="block text-xs font-semibold break-words" style={cChar}>{sel.nombre}</span>
              <span className="block text-[10px]" style={{ color: sel.cantidad > 0 ? COLORS.slate : COLORS.rojo }}>{existencia(sel)}</span>
            </span>
          ) : (
            <span className="text-xs flex items-center gap-1.5" style={cSlate}><Search size={13} /> {textoBoton || "Buscar o elegir artículo…"}</span>
          )}
          <ChevronDown size={14} color={COLORS.slate} className="shrink-0 mt-0.5" />
        </button>
      ) : (
        <div className="border rounded-md bg-white" style={{ borderColor: COLORS.orange }}>
          <div className="flex items-center gap-1.5 px-2.5 py-2 border-b" style={bLine}>
            <Search size={14} color={COLORS.slate} className="shrink-0" />
            <input autoFocus value={q} onChange={(e) => { setQ(e.target.value); setActivo(0); }} onKeyDown={teclas}
              placeholder="Escribe parte del nombre…" enterKeyHint="search"
              className="flex-1 min-w-0 text-sm outline-none bg-transparent" style={cChar} />
            <button type="button" onClick={() => { setAbierto(false); setQ(""); }} className="shrink-0 p-0.5" title="Cerrar">
              <X size={14} color={COLORS.slate} />
            </button>
          </div>
          <div ref={lista} role="listbox" className="overflow-y-auto" style={{ maxHeight: 240 }}>
            {filtrados.map((x, i) => (
              <button type="button" key={x.id} role="option" aria-selected={x.id === value}
                onClick={() => elegir(x)} onMouseEnter={() => setActivo(i)}
                className="w-full flex items-start justify-between gap-3 px-2.5 py-2 text-left border-b last:border-b-0"
                style={{ borderColor: COLORS.line, background: i === activo ? `${COLORS.orange}12` : "white" }}>
                <span className="text-xs min-w-0 break-words" style={{ ...cChar, fontWeight: x.id === value ? 700 : 500 }}>
                  {x.sku && <span className="font-mono text-[10px] mr-1.5" style={cSlate}>{x.sku}</span>}{x.nombre}
                </span>
                <span className="text-[10px] shrink-0 text-right" style={{ color: x.detalle ? COLORS.slate : x.cantidad > 0 ? COLORS.slate : COLORS.rojo, maxWidth: "55%" }}>
                  {x.detalle || existencia(x)}
                </span>
              </button>
            ))}
            {filtrados.length === 0 && !(onNuevo && q.trim()) && (
              <p className="px-2.5 py-3 text-xs text-center" style={cSlate}>
                {q.trim() ? `Ningún artículo coincide con “${q}”.` : "No hay artículos en el kardex de esta sede. Escribe el nombre para agregarlo."}
              </p>
            )}
            {/* Material que no está en el kardex: se agrega con el nombre escrito */}
            {onNuevo && q.trim() && !filtrados.some((x) => sinTildes(x.nombre) === sinTildes(q.trim())) && (
              <button type="button" onClick={() => { onNuevo(q.trim()); setAbierto(false); setQ(""); }}
                className="w-full flex items-center gap-1.5 px-2.5 py-2 text-left text-xs font-semibold border-t"
                style={{ borderColor: COLORS.line, color: COLORS.orange, background: "white" }}>
                <Plus size={13} /> Agregar “{q.trim()}” (no está en el kardex)
              </button>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function ConsumoStock({ item, stockSede, onRegistrar, onQuitar, readOnly, soloLista, sinValores }) {
  const [sel, setSel] = useState("");
  const [cant, setCant] = useState(1);

  // Sin valores (técnico): lo que ya se ve como "Usado" en Materiales no se repite aquí
  const enMateriales = new Set(sinValores ? pedidosVigentes(item).map((n) => consumoDeNecesidad(item, n)?.id) : []);
  const consumos = (item.consumos || []).filter((c) => !enMateriales.has(c.id));
  const total = sinValores ? 0 : costoConsumos(item);
  const art = stockSede.find((x) => x.id === sel);
  // Acepta coma o punto como separador decimal
  const numCant = Number(String(cant).replace(",", "."));
  const excede = art && numCant > art.cantidad;
  const valido = art && numCant > 0;
  // El técnico carga el material desde "Registrar avance"; aquí solo lo ve
  if (soloLista && consumos.length === 0) return null;

  return (
    <div>
      <div className="flex items-center justify-between mb-1.5 gap-2">
        <p className="text-[10px] font-semibold uppercase tracking-wide" style={cSlate}>Consumo de bodega</p>
        {total > 0 && <Chip color={COLORS.orange}>{money(total)}</Chip>}
      </div>

      {consumos.length > 0 && (
        <div className="space-y-1 mb-2">
          {consumos.map((c) => (
            <div key={c.id} className="flex items-center justify-between text-xs gap-2 border rounded-md px-2 py-1.5" style={bLine}>
              <span className="min-w-0 break-words" style={cChar}>{c.nombre} · {c.cantidad} {c.unidad}</span>
              <span className="flex items-center gap-2 shrink-0">
                {!sinValores && <span className="font-semibold" style={cOrange}>{money(c.cantidad * c.costoUnitario)}</span>}
                {!readOnly && <button onClick={() => onQuitar(c)}><Trash2 size={12} color={COLORS.slate} /></button>}
              </span>
            </div>
          ))}
        </div>
      )}

      {!readOnly && !soloLista && (
        <>
          {stockSede.length > 0 && (
            <>
              <SelectorArticulo articulos={stockSede} value={sel} onChange={(id) => { setSel(id); setCant(1); }} />
              <div className="flex items-center gap-1.5 mt-1.5">
                <span className="text-[10px] font-semibold uppercase tracking-wide" style={cSlate}>Cantidad</span>
                {/* Texto y no "number": así el teclado del celular deja escribir
                    punto o coma, sin depender del idioma del teléfono */}
                <input type="text" inputMode="decimal" value={cant}
                  onChange={(e) => setCant(e.target.value.replace(/[^0-9.,]/g, ""))}
                  className="w-20 border rounded-md px-2 py-1.5 text-xs outline-none" style={inputStyle} />
                {art && <span className="text-[10px]" style={cSlate}>{art.unidad}</span>}
                <button disabled={!valido}
                  onClick={() => { onRegistrar(art, numCant); setSel(""); setCant(1); }}
                  className="ml-auto text-xs font-semibold px-3 py-1.5 rounded-md text-white shrink-0 disabled:opacity-40"
                  style={{ background: COLORS.orange }}>
                  Cargar
                </button>
              </div>
              {art && (
                <p className="text-[10px] mt-1" style={{ color: excede ? COLORS.ambar : COLORS.slate }}>
                  {excede
                    ? `En bodega solo hay ${art.cantidad} ${art.unidad}; se registrará el consumo y la existencia quedará en cero.`
                    : `${money(art.costoUnitario)} por ${art.unidad} · subtotal ${money(art.costoUnitario * (numCant || 0))}`}
                </p>
              )}
            </>
          )}

          <p className="text-[10px] mt-1.5" style={cSlate}>
            {item.estado === "completada"
              ? "Orden finalizada: cargar descuenta de bodega y quitar devuelve a bodega; el costo se ajusta sin tocar las fechas ni el estado."
              : "Descuenta de bodega y carga al presupuesto de la sede. No requiere aprobación."}
          </p>
          {stockSede.length === 0 && (
            <p className="text-[10px] mt-1.5" style={cSlate}>
              No hay artículos en bodega para esta sede. Dalos de alta en Bodega para poder registrarlos aquí.
            </p>
          )}
        </>
      )}
    </div>
  );
}

/* --- Barra de presupuesto --- */

function PresupuestoBar({ p, compact }) {
  const est = ESTADO_PRESUPUESTO[p.estado];
  const wGast = Math.min(100, p.pct);
  return (
    <div>
      <div className="flex items-center justify-between gap-2 mb-1">
        <span className="text-xs font-semibold truncate" style={cChar}>{p.nombre || ""}</span>
        <span className="text-xs font-bold shrink-0" style={{ color: est.color }}>{money(p.gastado)} / {money(p.presupuesto)}</span>
      </div>
      <div className="h-2 rounded-full overflow-hidden flex" style={{ background: COLORS.line }}>
        <div style={{ width: `${wGast}%`, background: est.color }} />
      </div>
      {!compact && (
        <div className="flex items-center justify-between mt-1 gap-2 flex-wrap">
          <span className="text-[10px]" style={{ color: est.color }}>{est.label}</span>
          <span className="text-[10px]" style={cSlate}>
            {p.esMesActual ? `proyección ${money(p.proyeccion)}` : `${money(Math.max(0, p.disponible))} disponible`}
          </span>
        </div>
      )}
    </div>
  );
}

/* ============================================================================
   7. AUTENTICACIÓN  (una sola puerta de entrada; el rol define lo que se ve)
   ========================================================================= */

function Login({ usuarios, onLogin }) {
  const [nombre, setNombre] = useState("");
  const [clave, setClave] = useState("");
  const [showClave, setShowClave] = useState(false);
  const [error, setError] = useState("");
  const [intentos, setIntentos] = useState(0);
  const [bloqueoHasta, setBloqueoHasta] = useState(0);
  const [restante, setRestante] = useState(0);

  const bloqueado = restante > 0;

  // Cuenta regresiva mientras dura el bloqueo por intentos fallidos
  useEffect(() => {
    if (!bloqueoHasta) return;
    const id = setInterval(() => {
      const seg = Math.ceil((bloqueoHasta - Date.now()) / 1000);
      setRestante(seg > 0 ? seg : 0);
      if (seg <= 0) { setBloqueoHasta(0); setIntentos(0); }
    }, 500);
    return () => clearInterval(id);
  }, [bloqueoHasta]);

  const entrar = () => {
    if (bloqueado) return;

    // El nombre se compara sin distinguir mayúsculas ni espacios sobrantes,
    // porque se escribe a mano y nadie debería fallar por eso
    const buscado = nombre.trim().toLowerCase();
    const u = usuarios.find((x) => (x.nombre || "").trim().toLowerCase() === buscado);

    if (u && u.clave === clave) {
      setIntentos(0);
      onLogin(u);
      return;
    }

    /* Mensaje deliberadamente ambiguo: si dijera "ese usuario no existe",
       cualquiera podría averiguar qué nombres son válidos probando. */
    const n = intentos + 1;
    setIntentos(n);
    setClave("");
    if (n >= 5) {
      setBloqueoHasta(Date.now() + 30000);
      setRestante(30);
      setError("Demasiados intentos. Espera medio minuto antes de volver a probar.");
    } else {
      setError("Usuario o clave incorrectos.");
    }
  };

  return (
    <div className="max-w-sm mx-auto px-4 pt-12 pb-10">
      <div className="text-center mb-8">
        <img src={logoISE} alt="IndustriaMe"
          className="mx-auto w-auto object-contain" style={{ maxHeight: 92 }} />
        <h1 className="mt-4 font-bold text-xl" style={{ color: COLORS.charcoal, fontFamily: "'Barlow Condensed', sans-serif", letterSpacing: "0.02em" }}>
          Mantenimiento  - Innova Schools EC
        </h1>
        <p className="text-xs mt-1" style={cSlate}>IndustriaMe · Gestión de Activos</p>
      </div>

      <div className="space-y-3">
        <Field label="Usuario">
          <input value={nombre} autoComplete="username" autoCapitalize="words"
            onChange={(e) => { setNombre(e.target.value); setError(""); }}
            onKeyDown={(e) => e.key === "Enter" && entrar()}
            placeholder="Tu nombre de usuario" disabled={bloqueado}
            className="w-full border rounded-md px-3 py-2.5 text-sm outline-none disabled:opacity-50"
            style={inputStyle} />
        </Field>

        <Field label="Clave">
          <div className="relative">
            <input type={showClave ? "text" : "password"} value={clave} autoComplete="current-password"
              onChange={(e) => { setClave(e.target.value); setError(""); }}
              onKeyDown={(e) => e.key === "Enter" && entrar()}
              disabled={bloqueado}
              className="w-full border rounded-md px-3 py-2.5 pr-10 text-sm outline-none disabled:opacity-50"
              style={inputStyle} />
            <button onClick={() => setShowClave(!showClave)} className="absolute right-3 top-1/2 -translate-y-1/2">
              {showClave ? <EyeOff size={15} color={COLORS.slate} /> : <Eye size={15} color={COLORS.slate} />}
            </button>
          </div>
        </Field>

        {error && (
          <p className="text-xs" style={{ color: COLORS.rojo }}>
            {error}{bloqueado ? ` (${restante} s)` : ""}
          </p>
        )}

        <button onClick={entrar} disabled={bloqueado || !nombre.trim() || !clave}
          className="w-full py-2.5 rounded-md font-semibold text-sm text-white disabled:opacity-40"
          style={{ background: COLORS.orange }}>
          {bloqueado ? `Espera ${restante} s` : "Ingresar"}
        </button>

        <p className="text-[10px] text-center pt-1" style={cSlate}>
          ¿No recuerdas tu usuario o clave? Solicítalos al administrador del sistema.
        </p>
      </div>
    </div>
  );
}

function TarjetaResumenMes({ data, persist, sedes, mes }) {
  const [generando, setGenerando] = useState(false);
  const guardado = data.resumenesMes?.[mes];

  const generar = () => {
    setGenerando(true);
    const r = generarResumenUnificado(data, sedes, mes);
    const ahora = new Date();
    persist((data) => ({
      ...data,
      resumenesMes: {
        ...data.resumenesMes,
        [mes]: { ...r, generadoEn: `${fmtDate(ahora)} · ${fmtHora(ahora)}` },
      },
    }));
    setGenerando(false);
  };

  return (
    <div className="border rounded-md p-3" style={{ ...cardStyle, borderLeft: `3px solid ${COLORS.orange}` }}>
      <div className="flex items-center justify-between gap-2 mb-2 flex-wrap">
        <p className="text-xs font-semibold uppercase tracking-wide" style={cSlate}>Resumen del mes · {mesLabel(mes)}</p>
        {guardado && (
          <button onClick={generar} disabled={generando}
            className="flex items-center gap-1 text-[10px] font-semibold disabled:opacity-50" style={cOrange}>
            <RefreshCw size={11} /> Regenerar
          </button>
        )}
      </div>

      {!guardado ? (
        <div className="text-center py-2">
          <p className="text-xs mb-3" style={cSlate}>
            Genera un resumen en lenguaje simple con las solicitudes resueltas, el cumplimiento de preventivos,
            el tiempo de atención por criticidad, el uso del presupuesto de materiales, la satisfacción y lo que
            queda pendiente; y, por sede, sus cifras, los servicios por aprobar y las fallas que se repiten.
            Actívalo cuando ya tengas suficiente información del periodo — al inicio del mes los datos suelen ser parciales.
          </p>
          <button onClick={generar} disabled={generando}
            className="inline-flex items-center gap-1.5 text-xs font-semibold px-4 py-2 rounded-md text-white disabled:opacity-50"
            style={{ background: COLORS.orange }}>
            <FileText size={13} /> {generando ? "Generando…" : "Generar resumen"}
          </button>
        </div>
      ) : (
        <>
          <p className="text-sm leading-relaxed" style={cChar}>
            {guardado.parrafo.map((seg, i) => (seg.b ? <b key={i}>{seg.t}</b> : <span key={i}>{seg.t}</span>))}
          </p>
          <ul className="mt-2.5 space-y-1.5">
            {guardado.vinetas.map((v) => (
              <li key={v.sedeId} className="text-xs flex items-start gap-2" style={cChar}>
                <span className="w-1.5 h-1.5 rounded-full mt-1.5 shrink-0" style={{ background: sedeColor(data.sedes, v.sedeId) }} />
                <span><b>{v.nombre}:</b> {v.texto}</span>
              </li>
            ))}
          </ul>
          <p className="text-[10px] mt-2.5 pt-2 border-t" style={{ ...cSlate, borderColor: COLORS.line }}>
            Generado el {guardado.generadoEn}
          </p>
        </>
      )}
    </div>
  );
}

function Dashboard({ data, persist, sedes, mes, onMesChange, mostrarPresupuesto, mostrarCosto, mostrarSatisfaccion }) {
  const sedeIds = sedes.map((s) => s.id);
  const [sedeFiltro, setSedeFiltro] = useState(null);
  const [avisoReporte, setAvisoReporte] = useState("");
  const [genPDF, setGenPDF] = useState(false);
  const [progMes, setProgMes] = useState("");

  /* El PDF del mes puede tardar unos segundos, así que el avance se muestra
     en el botón en lugar de dejar la pantalla sin respuesta. */
  const pdfMensual = async () => {
    setGenPDF(true); setAvisoReporte(""); setProgMes("Preparando…");
    try {
      const blob = await generarPDF(construirReporteMensualHTML(data, mes), { onProgreso: setProgMes });
      const nombre = `reporte-gestion-${mes}.pdf`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = nombre;
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setAvisoReporte(`Descargado ${nombre}`);
    } catch (e) {
      console.error("[pdf]", e);
      setAvisoReporte("No se pudo generar el PDF del mes.");
    } finally {
      setGenPDF(false); setProgMes("");
      setTimeout(() => setAvisoReporte(""), 6000);
    }
  };

  const solicitudes = data.solicitudes.filter((s) => sedeIds.includes(s.sedeId) && (!sedeFiltro || s.sedeId === sedeFiltro));
  const ordenes = data.ordenes.filter((o) => sedeIds.includes(o.sedeId) && (!sedeFiltro || o.sedeId === sedeFiltro));
  const serviciosDash = (data.servicios || []).filter((s) => sedeIds.includes(s.sedeId) && (!sedeFiltro || s.sedeId === sedeFiltro));

  /* Actividades del mes con el mismo criterio que el reporte PDF: órdenes y
     solicitudes por su mes contable (cierre, si no la fecha programada, si
     no la del reporte) y servicios por su fecha programada. */
  // Correctivas: las reportadas en el mes; resueltas: las cerradas en el mes
  const solMes = solicitudes.filter((x) => mesKey(x.fecha) === mes);
  const resueltasMes = solicitudes.filter((x) => mesCierre(x) === mes).length;
  const ordMes = ordenes.filter((x) => mesContable(x) === mes);
  const srvMes = serviciosDash.filter((x) => mesKey(x.fecha) === mes);
  const hechas = (xs) => xs.filter((x) => x.estado === "completada").length;
  const completadasMes = resueltasMes + hechas(ordMes) + hechas(srvMes);

  const alcance = sedeFiltro ? [sedeFiltro] : sedeIds;
  const kpi = useMemo(() => indicadoresMes(data, alcance, mes), [data, sedeFiltro, mes, sedeIds.join(",")]);
  const serieCosto = useMemo(() => serieCostoEstudiante(data, alcance, mes), [data, sedeFiltro, mes, sedeIds.join(",")]);
  const serieKPI = useMemo(() => serieConfiabilidad(data, alcance, mes), [data, sedeFiltro, mes, sedeIds.join(",")]);
  // Sede desplegada en la tarjeta de presupuesto, con sus órdenes del mes
  const [detallePres, setDetallePres] = useState(null);
  const [verServ, setVerServ] = useState(false);     // costo por estudiante: desglose de servicios ejecutados
  const detalleServ = verServ ? alcance.flatMap((id) => detalleServiciosEjecutadosSedeMes(data, id, mes))
    .sort((x, y) => String(x.fecha).localeCompare(String(y.fecha))) : [];
  const actividadesPres = detallePres
    ? actividadesDeSedeMes(data, detallePres, mes)
        .filter((a) => costoConsumos(a) > 0)
    : [];
  const avanceGlobal = useMemo(() => avancePlan(data, alcance, mes), [data, sedeFiltro, mes, sedeIds.join(",")]);
  const sat = useMemo(() => satisfaccion(data, alcance), [data, sedeFiltro, sedeIds.join(",")]);
  const avancePorSede = useMemo(
    () => sedes.filter((s) => !sedeFiltro || s.id === sedeFiltro)
      .map((s) => ({ ...avancePlan(data, [s.id], mes), sedeId: s.id, nombre: s.nombre }))
      .filter((a) => a.total > 0),
    [data, sedeFiltro, mes, sedeIds.join(",")]
  );

  const presupuestos = sedes.map((s) => ({ ...presupuestoSedeMes(data, s.id, mes), nombre: s.nombre }));
  const gastoMes = presupuestos.reduce((a, p) => a + p.gastado, 0);
  const presupuestoMes = presupuestos.reduce((a, p) => a + p.presupuesto, 0);

  const porSede = sedes.map((s) => ({
    id: s.id,
    nombre: s.nombre.length > 10 ? s.nombre.slice(0, 9) + "…" : s.nombre,
    correctivos: data.solicitudes.filter((x) => x.sedeId === s.id && mesKey(x.fecha) === mes).length,
    preventivos: data.ordenes.filter((x) => x.sedeId === s.id && mesContable(x) === mes).length,
    servicios: (data.servicios || []).filter((x) => x.sedeId === s.id && mesKey(x.fecha) === mes).length,
  }));

  const sedeSel = sedeFiltro ? sedes.find((s) => s.id === sedeFiltro) : null;

  return (
    <div className="mt-4 space-y-4">
      {/* Periodo del tablero y emisión del reporte de gestión */}
      <div className="flex items-center justify-between gap-2 flex-wrap border rounded-md p-2.5" style={cardStyle}>
        <div className="flex items-center gap-2">
          <span className="text-[10px] font-semibold uppercase tracking-wide" style={cSlate}>Periodo</span>
          <MesSelector mes={mes} onChange={onMesChange} />
        </div>
        {mostrarCosto && (
          <div className="flex items-center gap-1.5 flex-wrap">
            <button onClick={pdfMensual} disabled={genPDF}
              className="flex items-center gap-1.5 text-xs font-semibold px-3 py-2 rounded-md text-white disabled:opacity-40"
              style={{ background: COLORS.orange }}>
              <Download size={13} /> {genPDF ? (progMes || "Generando…") : "Descargar reporte mensual"}
            </button>
          </div>
        )}
      </div>
      {avisoReporte && (
        <p className="text-[11px] rounded-md px-3 py-2" style={{ background: `${COLORS.ambar}18`, color: COLORS.charcoal }}>
          {avisoReporte}
        </p>
      )}

      {sedes.length > 1 && (
        <div className="flex items-center gap-2 flex-wrap">
          <button onClick={() => setSedeFiltro(null)} className="text-[11px] font-semibold px-2.5 py-1.5 rounded-md border"
            style={{ borderColor: !sedeFiltro ? COLORS.orange : COLORS.line, color: !sedeFiltro ? COLORS.orange : COLORS.slate, background: !sedeFiltro ? `${COLORS.orange}12` : "white" }}>
            Todas
          </button>
          {sedes.map((s) => (
            <button key={s.id} onClick={() => setSedeFiltro(s.id === sedeFiltro ? null : s.id)}
              className="text-[11px] font-semibold px-2.5 py-1.5 rounded-md border flex items-center gap-1.5"
              style={{ borderColor: sedeFiltro === s.id ? sedeColor(data.sedes, s.id) : COLORS.line, color: sedeFiltro === s.id ? sedeColor(data.sedes, s.id) : COLORS.slate, background: sedeFiltro === s.id ? `${sedeColor(data.sedes, s.id)}12` : "white" }}>
              <span className="w-1.5 h-1.5 rounded-full" style={{ background: sedeColor(data.sedes, s.id) }} />
              {s.nombre}
            </button>
          ))}
        </div>
      )}

      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        <Stat label="Correctivas del mes" value={solMes.length} icon={<AlertTriangle size={14} />} color={COLORS.charcoal} sub={`${resueltasMes} resueltas en el mes`} />
        <Stat label="Preventivas del mes" value={ordMes.length} icon={<ClipboardList size={14} />} color={COLORS.orange} sub={`${hechas(ordMes)} completadas`} />
        <Stat label="Servicios del mes" value={srvMes.length} icon={<Wrench size={14} />} color="#3B6EA5" sub={`${hechas(srvMes)} completados`} />
        <Stat label="Total completadas" value={completadasMes} icon={<CheckCircle2 size={14} />} color={COLORS.verde} sub="Correctivas, preventivas y servicios cerrados en el mes" />
      </div>

      {/* Actividades por sede + avance del plan preventivo */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        <div className="border rounded-md p-3" style={cardStyle}>
          <p className="text-xs font-semibold uppercase tracking-wide mb-2" style={cSlate}>Actividades por sede</p>
          <ResponsiveContainer width="100%" height={200}>
            <BarChart data={porSede}>
              <CartesianGrid stroke={COLORS.line} vertical={false} />
              <XAxis dataKey="nombre" tick={{ fontSize: 11, fill: COLORS.slate }} axisLine={false} tickLine={false} />
              <YAxis tick={{ fontSize: 11, fill: COLORS.slate }} axisLine={false} tickLine={false} allowDecimals={false} />
              <Tooltip />
              <Legend iconType="circle" wrapperStyle={{ fontSize: 11 }} />
              <Bar dataKey="preventivos" name="Preventivos" fill={COLORS.orange} radius={[4, 4, 0, 0]} />
              <Bar dataKey="correctivos" name="Correctivos" fill={COLORS.charcoal} radius={[4, 4, 0, 0]} />
              <Bar dataKey="servicios" name="Servicios" fill="#3B6EA5" radius={[4, 4, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>

        <div className="border rounded-md p-3" style={cardStyle}>
          <div className="flex items-center justify-between gap-2 mb-3">
            <p className="text-xs font-semibold uppercase tracking-wide" style={cSlate}>Cumplimiento del plan preventivo</p>
            {avanceGlobal.cumplimiento !== null && (
              <Chip color={colorCumpl(avanceGlobal.cumplimiento)}>{avanceGlobal.cumplimiento.toFixed(0)}% completado</Chip>
            )}
          </div>

          {avancePorSede.length > 0 ? (
            <div className="space-y-3">
              {avancePorSede.map((a) => (
                <div key={a.sedeId}>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <span className="text-xs font-semibold truncate flex items-center gap-1.5" style={cChar}>
                      <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ background: sedeColor(data.sedes, a.sedeId) }} />
                      {a.nombre}
                    </span>
                    <span className="text-xs font-bold shrink-0" style={{ color: colorCumpl(a.cumplimiento) }}>
                      {a.cumplimiento === null ? "—" : `${a.cumplimiento.toFixed(0)}%`}
                    </span>
                  </div>
                  <div className="h-3 rounded-sm overflow-hidden flex" style={{ background: COLORS.line }}>
                    <div style={{ width: `${a.total ? (a.completadas / a.total) * 100 : 0}%`, background: COLORS.verde }} title={`${a.completadas} completadas`} />
                    <div style={{ width: `${a.total ? (a.enEjecucion / a.total) * 100 : 0}%`, background: COLORS.orange }} title={`${a.enEjecucion} en ejecución`} />
                    <div style={{ width: `${a.total ? (a.conAtraso / a.total) * 100 : 0}%`, background: COLORS.ambar }} title={`${a.conAtraso} cumplida(s) con atraso`} />
                    <div style={{ width: `${a.total ? (a.sinProgramar / a.total) * 100 : 0}%`, background: COLORS.rojo }} title={`${a.sinProgramar} sin programar`} />
                    <div style={{ width: `${a.total ? (a.noRealizadas / a.total) * 100 : 0}%`, background: COLORS.vino }} title={`${a.noRealizadas} no realizada(s)`} />
                  </div>
                  <p className="text-[10px] mt-1" style={cSlate}>
                    {resumenAvance(a)}
                  </p>
                </div>
              ))}

              <div className="flex items-center gap-3 flex-wrap pt-2 border-t" style={bLine}>
                {[["Completadas", COLORS.verde], ["En Ejecución", COLORS.orange], ["Cumplida con atraso", COLORS.ambar],
                  ["Sin Programar", COLORS.rojo], ["No realizada", COLORS.vino]].map(([l, c]) => (
                  <span key={l} className="flex items-center gap-1 text-[10px]" style={cSlate}>
                    <span className="w-2.5 h-2.5 rounded-sm" style={{ background: c }} />{l}
                  </span>
                ))}
              </div>
            </div>
          ) : <Empty>Aún no hay planes que apliquen a estas sedes.</Empty>}
        </div>
      </div>

      {/* Indicadores de confiabilidad */}
      <div className={`grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 ${mostrarSatisfaccion ? "xl:grid-cols-4" : ""} gap-3`}>
        <TarjetaConfiabilidad
          titulo="MTBF · entre fallas" valor={kpi.mtbf} meta={7} campo="mtbf" serie={serieKPI}
          detalle={kpi.nFallas > 0 ? `${kpi.diasTranscurridos} d ÷ ${kpi.nFallas} correctivos` : "Sin correctivos"}
          desglose={kpi.porCriticidad} notaDesglose="Días entre fallas, por criticidad · nº de casos" />
        <TarjetaConfiabilidad
          titulo="MTTR · tiempo de respuesta" valor={kpi.mttr} meta={META_MTTR_GLOBAL} invertido campo="mttr" serie={serieKPI}
          detalle={kpi.cerrados > 0 ? `${kpi.cerrados} cierre(s)` : "Sin cierres"}
          desglose={kpi.porCriticidad} notaDesglose="Barra llena = meta alcanzada · nº de cierres"
          data={data} mostrarCosto={mostrarCosto} />
        <TarjetaConfiabilidad
          titulo="MTTA · tiempo de atención" modo="atencion" data={data} mostrarCosto={mostrarCosto} valor={kpi.mtta} meta={META_MTTR_GLOBAL} invertido campo="mtta" serie={serieKPI}
          detalle={kpi.atendidas > 0 ? `${kpi.atendidas} inicio(s)` : "Sin inicios"}
          desglose={kpi.porCriticidadMtta} notaDesglose="De la solicitud a iniciar la orden · barra llena = meta alcanzada · nº de inicios" />
        {mostrarSatisfaccion && <TarjetaSatisfaccion sat={sat} data={data} mostrarCosto={mostrarCosto} />}
      </div>

      {/* Tendencia del costo por estudiante — solo para administración y cliente */}
      {mostrarCosto && (
        <div className="border rounded-md p-3" style={cardStyle}>
          <div className="flex items-center justify-between gap-2 mb-1 flex-wrap">
            <p className="text-xs font-semibold uppercase tracking-wide" style={cSlate}>Costo por estudiante</p>
            <span className="text-sm font-bold" style={cOrange}>
              {kpi.costoPorEstudiante !== null ? money(kpi.costoPorEstudiante) : "—"}
            </span>
          </div>
          <p className="text-[10px] mb-2" style={cSlate}>Fee de servicio + materiales + servicios externos</p>
          <ResponsiveContainer width="100%" height={185}>
            <LineChart data={serieCosto} margin={{ top: 5, right: 8, left: -12, bottom: 0 }}>
              <CartesianGrid stroke={COLORS.line} vertical={false} />
              <XAxis dataKey="mes" tick={{ fontSize: 11, fill: COLORS.slate }} axisLine={false} tickLine={false} />
              <YAxis tick={{ fontSize: 11, fill: COLORS.slate }} axisLine={false} tickLine={false} tickFormatter={(v) => `$${v}`} />
              <Tooltip formatter={(v) => [money(v), "Costo por estudiante"]} />
              <Line type="monotone" dataKey="costo" stroke={COLORS.orange} strokeWidth={2.5}
                dot={{ r: 3, fill: COLORS.orange }} activeDot={{ r: 5 }} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
          {kpi.costoTotal > 0 && (
            <div className="mt-2 pt-2 border-t space-y-1" style={bLine}>
              {[
                ["Fee de servicio", kpi.costoFee, COLORS.verde],
                ["Materiales", kpi.costoMateriales, COLORS.orange],
                ["Servicios externos", kpi.costoServicios, "#3B6EA5"],
              ].map(([label, val, color]) => (
                <div key={label}>
                  <div className="flex items-center justify-between text-[11px]">
                    {label === "Servicios externos" && val > 0 ? (
                      <button type="button" onClick={() => setVerServ(!verServ)} className="flex items-center gap-1.5" style={cChar}>
                        <span className="w-2 h-2 rounded-full" style={{ background: color }} />{label}
                        <span className="text-[10px]" style={cSlate}>{verServ ? "▲" : "▼ ver detalle"}</span>
                      </button>
                    ) : (
                      <span className="flex items-center gap-1.5" style={cChar}>
                        <span className="w-2 h-2 rounded-full" style={{ background: color }} />{label}
                      </span>
                    )}
                    <span className="font-semibold" style={{ color }}>{money(val)}</span>
                  </div>
                  {label === "Servicios externos" && verServ && (
                    <div className="mt-1 mb-1 ml-3.5 border rounded-md bg-white" style={bLine}>
                      {detalleServ.length === 0 ? <p className="px-2 py-1.5 text-[10px]" style={cSlate}>Sin servicios ejecutados este mes.</p> : detalleServ.map((x, k) => (
                        <div key={x.key} className="flex items-start justify-between gap-2 px-2 py-1 text-[10px]" style={{ borderTop: k ? `1px solid ${COLORS.line}` : "none" }}>
                          <span className="min-w-0" style={cChar}>
                            <b>{x.codigo}</b> · {x.detalle}
                            <span className="block" style={cSlate}>{x.fecha ? fmtDMY(x.fecha) : "—"}{!sedeFiltro && sedeIds.length > 1 ? ` · ${sedeNombre(data.sedes, x.sedeId)}` : ""}</span>
                          </span>
                          <span className="font-semibold shrink-0" style={{ color }}>{money(x.valor)}</span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {mostrarPresupuesto && (
        <div className="border rounded-md p-3" style={cardStyle}>
          <p className="text-xs font-semibold uppercase tracking-wide mb-3" style={cSlate}>
            Presupuesto de materiales {sedeSel ? `· ${sedeSel.nombre}` : ""}
          </p>
          <div className="flex items-baseline gap-2 mb-3 flex-wrap">
            <span className="text-2xl font-bold" style={{ color: COLORS.charcoal, fontFamily: "'Barlow Condensed', sans-serif" }}>{money(gastoMes)}</span>
            <span className="text-xs" style={cSlate}>de {money(presupuestoMes)} en materiales</span>
          </div>
          {/* Mismo comportamiento que la vista Presupuesto: al tocar una sede
              se despliegan las órdenes con su gasto del mes. */}
          <div className="space-y-2.5">
            {presupuestos.filter((p) => !sedeFiltro || p.sedeId === sedeFiltro).map((p) => {
              const abierta = detallePres === p.sedeId;
              const est = ESTADO_PRESUPUESTO[p.estado];
              return (
                <div key={p.sedeId}>
                  {/* El clic vive en la barra, no en el contenedor: dentro del
                      detalle hay botones y no pueden anidarse en otro botón. */}
                  <button onClick={() => setDetallePres(abierta ? null : p.sedeId)} className="w-full text-left">
                    <PresupuestoBar p={p} />
                  </button>
                  {abierta && (
                    <div className="mt-2 pl-2 border-l-2 space-y-1" style={{ borderColor: est.color }}>
                      {actividadesPres.map((a) => {
                        const real = costoConsumos(a);
                        return (
                          <div key={a.id} className="flex items-center justify-between text-[11px] gap-2">
                            <span className="min-w-0 truncate" style={cChar}>{a.codigo} · {a.tarea || a.descripcion}</span>
                            <span className="flex items-center gap-1.5 shrink-0">
                              <span className="font-semibold" style={cOrange}>
                                {money(real)}
                              </span>
                              <BotonDetalle item={a} size={12} />
                            </span>
                          </div>
                        );
                      })}
                      {actividadesPres.length === 0 && <p className="text-[11px]" style={cSlate}>Sin gastos registrados este mes.</p>}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {mostrarCosto && <TarjetaResumenMes data={data} persist={persist} sedes={sedes} mes={mes} />}
    </div>
  );
}

/* ============================================================================
   9. VISTA SOLICITANTE  (una sede: dashboard + solicitudes)
   ========================================================================= */

/* Filtros de "Mis solicitudes". Agrupan estados en las tres etapas que le
   importan al solicitante: lo que espera, lo que ya está en marcha y lo
   terminado. Los estados internos del sistema se agrupan aquí. */
/* Tarjeta de una solicitud propia. Se muestra compacta y el botón de
   información abre la ficha completa, para que la lista se pueda recorrer
   de un vistazo aunque haya muchas. */
function TarjetaSolicitudMia({ s, data, onCalificar, onActualizar, califInicial = 0, ajena = false }) {
  const [abierta, setAbierta] = useState(false);
  const porCalificar = !ajena && s.estado === "completada" && !s.calificacion && !s.esServicio;
  // Mientras la novedad no esté cerrada, el solicitante puede sumar o
  // cambiar su foto — sirve cuando se le olvidó adjuntarla al reportarla.
  const puedeEditarFoto = !ajena && !!onActualizar && s.estado !== "completada" && !s.esServicio;

  return (
    <div className="border rounded-md" style={{ ...cardStyle, borderLeft: `3px solid ${ESTADOS[s.estado]?.color || COLORS.line}` }}>
      <div className="p-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-[10px] font-bold" style={cOrange}>{s.codigo}</span>
              {s.esServicio && <TipoChip tipo="servicio" />}
              <EstadoChip estado={s.estado} />
              {s.criticidad && <Chip color={CRITICIDAD[s.criticidad].color}>{CRITICIDAD[s.criticidad].label}</Chip>}
              {porCalificar && <Chip color={COLORS.ambar}>Por calificar</Chip>}
              {s.calificacion > 0 && <Estrellas valor={s.calificacion} size={11} readOnly />}
            </div>
            <p className="text-sm font-semibold mt-1 truncate" style={cChar}>{s.descripcion}</p>
            <p className="text-[11px] truncate" style={cSlate}>{ubicacionTexto(data.sedes, s)}</p>
          </div>

          <div className="flex flex-col items-end gap-1 shrink-0">
            {fotosSolicitudDe(s).length > 0 && <Camera size={12} color={COLORS.slate} title="Tiene foto" />}
            <Clip item={s} />
            <button onClick={() => setAbierta(!abierta)} title="Ver toda la información"
              className="opacity-60 hover:opacity-100">
              <Info size={15} color={COLORS.slate} />
            </button>
          </div>
        </div>
        <p className="text-[10px] mt-1" style={cSlate}>{s.fecha} · {s.hora}{ajena ? ` · Reportó ${usuarioNombre(data.usuarios, s.solicitanteId)}` : ""}</p>
        {/* La calificación va a la vista, sin tener que abrir el detalle */}
        {!ajena && s.estado === "completada" && !s.esServicio && (
          <BloqueCalificacion solicitud={s} onCalificar={onCalificar} estrellasIniciales={califInicial} />
        )}
        {s.esServicio && (
          <p className="text-[11px] mt-1.5 rounded-md px-2 py-1.5" style={{ background: "#7B5EA712", color: COLORS.charcoal }}>
            Tu solicitud requiere un trabajo mayor y se atiende como <b>servicio externo</b>: {ESTADOS[s.estado]?.label || s.estado}
            {s.fechaProgramada ? ` · programado el ${s.fechaProgramada}` : ""}.
          </p>
        )}
      </div>

      {abierta && s.esServicio && (
        <div className="px-3 pb-3 border-t pt-3" style={bLine}>
          <FichaServicio srv={(data.servicios || []).find((x) => x.id === s.id) || s} data={data} costos={false} />
        </div>
      )}

      {abierta && !s.esServicio && (
        <div className="px-3 pb-3 border-t pt-3 space-y-2" style={bLine}>
          <div className="grid grid-cols-2 gap-2 text-xs">
            <div>
              <p className="font-semibold" style={cSlate}>Atiende</p>
              <p style={cChar}>{s.tecnicoId ? usuarioNombre(data.usuarios, s.tecnicoId) : "Por asignar"}</p>
            </div>
            <div>
              <p className="font-semibold" style={cSlate}>Programado</p>
              <p style={cChar}>{s.fechaProgramada || "Sin fecha"}</p>
            </div>
          </div>

          {s.fechaCompletada && (
            <p className="text-[11px] font-semibold" style={{ color: COLORS.verde }}>
              Finalizada el {s.fechaCompletada}{s.horaCompletada ? ` · ${s.horaCompletada}` : ""}
              {` · atendida en ${duracionTexto(horasEntre(s.fecha, s.hora, s.fechaCompletada, s.horaCompletada) / 24)}`}
            </p>
          )}

          <FotosEvidencia fotos={fotosSolicitudDe(s)} readOnly={!puedeEditarFoto} label={ajena ? "Fotos del solicitante" : "Fotos que enviaste"} carpeta="solicitudes"
            onChange={(fotos) => onActualizar(patchFotosSolicitud(fotos))} />

          <FotosEvidencia fotos={fotosDe(s)} readOnly />
          <AdjuntosPDF item={s} usuarios={data.usuarios} />

          {resolucionDe(s) && (
            <p className="text-xs rounded p-2" style={{ background: COLORS.cream, color: COLORS.charcoal }}>
              <strong>Resuelto:</strong> {resolucionDe(s)}
            </p>
          )}

        </div>
      )}
    </div>
  );
}

/* ============================================================================
   REPORTAR NOVEDAD  ·  formulario único
   ----------------------------------------------------------------------------
   Los tres roles reportan contra la misma colección de solicitudes, así que
   usan el mismo formulario y guardan exactamente los mismos campos. Lo único
   que cambia es cómo se elige la ubicación y quién queda como reportante:

     · Solicitante  → ubicación fija (llega del árbol o del QR), reporta a su nombre
     · Técnico      → elige sede, fase y activo; reporta a su nombre
     · Supervisor   → elige ubicación y además a quién se le atribuye

   Antes eran dos componentes distintos y el del técnico no permitía adjuntar
   foto, que es justo lo más útil de un hallazgo en campo.
========================================================================== */
function FormReportarNovedad({
  user, sedes, usuarios, onSubmit, onClose,
  ubicacion,            // si viene, la ubicación es fija y no se puede cambiar
  elegirSolicitante,    // solo el supervisor atribuye el reporte a otra persona
}) {
  const fija = !!ubicacion;
  const [sedeId, setSedeId] = useState(ubicacion?.sedeId || sedes[0]?.id || "");
  const [faseId, setFaseId] = useState(ubicacion?.faseId || "");
  const [activoId, setActivoId] = useState(ubicacion?.activoId || "");
  const [descripcion, setDescripcion] = useState("");
  const [criticidad, setCriticidad] = useState("");
  const [fotos, setFotos] = useState([]);
  const [solicitanteId, setSolicitanteId] = useState(user.id);
  const [infra, setInfra] = useState(false);
  const [enviando, setEnviando] = useState(false);
  // Técnico y supervisor pueden reportar algo que ya pasó (o que ya atendieron); null = ahora
  const [momento, setMomento] = useState(null);
  const conMomento = ["tecnico", "admin"].includes(user.rol);

  const sede = sedes.find((s) => s.id === sedeId);
  const fase = sede?.fases.find((f) => f.id === faseId);
  const ahora = new Date();
  const valido = sedeId && descripcion.trim() && solicitanteId && momentoOk(momento, "");

  // Quién pudo haber detectado la novedad en esa sede
  const posiblesSolicitantes = elegirSolicitante
    ? (usuarios || []).filter((u) =>
        u.id === user.id ||
        ((u.rol === "solicitante" || u.rol === "tecnico") && (u.sedeIds || []).includes(sedeId)))
    : [];

  // Si al cambiar de sede el reportante elegido ya no aplica, vuelve a quien registra
  useEffect(() => {
    if (!elegirSolicitante) return;
    if (!posiblesSolicitantes.some((u) => u.id === solicitanteId)) setSolicitanteId(user.id);
  }, [sedeId]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <div className="space-y-4">
      {fija && <ReadOnly>{ubicacionTexto(sedes, ubicacion)}</ReadOnly>}

      <div className="grid grid-cols-2 gap-2 text-xs">
        <div>
          <p className="font-semibold" style={cSlate}>{elegirSolicitante ? "Registra" : "Reporta"}</p>
          <p style={cChar}>{user.nombre}</p>
        </div>
        {!conMomento && (
          <div>
            <p className="font-semibold" style={cSlate}>Fecha y hora</p>
            <p style={cChar}>{fmtDate(ahora)} · {fmtHora(ahora)}</p>
          </div>
        )}
      </div>
      {conMomento && <MomentoRegistro valor={momento} onChange={setMomento} etiqueta="¿Cuándo ocurrió?" />}

      {!fija && (
        <>
          <Field label="Sede">
            <select value={sedeId} onChange={(e) => { setSedeId(e.target.value); setFaseId(""); setActivoId(""); }}
              className="w-full border rounded-md px-2 py-2 text-sm" style={inputStyle}>
              {sedes.map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}
            </select>
          </Field>

          {elegirSolicitante && (
            <Field label="Reportado por" hint="Quién detectó la novedad. Queda como solicitante de la orden.">
              <select value={solicitanteId} onChange={(e) => setSolicitanteId(e.target.value)}
                className="w-full border rounded-md px-2 py-2 text-sm" style={inputStyle}>
                {posiblesSolicitantes.map((u) => (
                  <option key={u.id} value={u.id}>
                    {u.nombre}{u.id === user.id ? " (yo)" : ` · ${ROLES[u.rol]?.label || u.rol}`}
                  </option>
                ))}
              </select>
            </Field>
          )}

          <Field label="Fase">
            <select value={faseId} onChange={(e) => { setFaseId(e.target.value); setActivoId(""); }}
              className="w-full border rounded-md px-2 py-2 text-sm" style={inputStyle}>
              <option value="">Selecciona una fase</option>
              {(sede?.fases || []).map((f) => <option key={f.id} value={f.id}>{f.nombre}</option>)}
            </select>
          </Field>

          {faseId && (
            <Field label="Activo">
              <select value={activoId} onChange={(e) => setActivoId(e.target.value)}
                className="w-full border rounded-md px-2 py-2 text-sm" style={inputStyle}>
                <option value="">Selecciona un activo</option>
                {(fase?.activos || []).map((a) => <option key={a.id} value={a.id}>{a.nombre}</option>)}
              </select>
            </Field>
          )}
        </>
      )}

      <Field label="Detalle de la novedad">
        <textarea value={descripcion} onChange={(e) => setDescripcion(e.target.value)} rows={3}
          placeholder="Describe lo que ocurre..." className={`${inputCls} resize-none`} style={inputStyle} />
      </Field>

      <Field label="Criticidad (opcional)">
        <div className="grid grid-cols-4 gap-1.5">
          {CRITICIDAD_IDS.map((c) => (
            <button key={c} onClick={() => setCriticidad(criticidad === c ? "" : c)}
              className="text-[11px] font-semibold py-2 rounded-md border"
              style={{
                borderColor: criticidad === c ? CRITICIDAD[c].color : COLORS.line,
                background: criticidad === c ? `${CRITICIDAD[c].color}15` : "white",
                color: criticidad === c ? CRITICIDAD[c].color : COLORS.slate,
              }}>
              {CRITICIDAD[c].label}
            </button>
          ))}
        </div>
      </Field>

      <FotosEvidencia fotos={fotos} onChange={setFotos} label="Fotos de la novedad (opcional)" carpeta="solicitudes" />

      {/* El técnico la marca después de revisarla, desde la orden */}
      {user.rol !== "tecnico" && (
        <label className="flex items-start gap-2 text-xs cursor-pointer" style={cChar}>
          <input type="checkbox" checked={infra} onChange={(e) => setInfra(e.target.checked)} className="mt-0.5" />
          <span><b>Corresponde a infraestructura</b> (no a mantenimiento)</span>
        </label>
      )}

      {/* Se espera la confirmación de guardado antes de cerrar: antes el modal
          se cerraba de inmediato y, si el envío fallaba, la novedad se perdía
          sin que el usuario se enterara. */}
      <button disabled={!valido || enviando}
        onClick={async () => {
          setEnviando(true);
          try {
            await onSubmit({ sedeId, faseId, activoId, descripcion, criticidad, fotos, solicitanteId, momento, area: infra ? "infraestructura" : "" });
            onClose();
          } finally {
            setEnviando(false);
          }
        }}
        className="w-full py-2.5 rounded-md font-semibold text-sm text-white flex items-center justify-center gap-2 disabled:opacity-40"
        style={{ background: COLORS.orange }}>
        <Send size={14} /> {enviando ? "Enviando…" : "Reportar novedad"}
      </button>
    </div>
  );
}

function BuscadorQR({ sedes, onFound }) {
  const videoRef = useRef(null);
  const lienzoRef = useRef(null);
  const streamRef = useRef(null);
  const pararRef = useRef(false);

  const [escaneando, setEscaneando] = useState(false);
  const [error, setError] = useState("");
  const [aviso, setAviso] = useState("");
  const [manual, setManual] = useState(false);
  const [value, setValue] = useState("");

  const soportaCamara = typeof navigator !== "undefined" && !!navigator.mediaDevices?.getUserMedia;

  const resolver = (texto) => {
    const activos = flattenActivos(sedes);
    const crudo = (texto || "").trim();
    let id = crudo;
    try { id = new URL(crudo).searchParams.get("activo") || crudo; } catch (_) {}
    return activos.find((a) => a.activoId === id) ||
      activos.find((a) => a.activoNombre.toLowerCase() === crudo.toLowerCase());
  };

  const detener = () => {
    pararRef.current = true;
    streamRef.current?.getTracks().forEach((t) => t.stop());
    streamRef.current = null;
    setEscaneando(false);
    setAviso("");
  };

  // Cerrar la cámara si el componente se desmonta con el escaneo activo
  useEffect(() => detener, []); // eslint-disable-line react-hooks/exhaustive-deps

  const abrirCamara = async () => {
    setError(""); setAviso("");
    if (!soportaCamara) {
      setError("Este navegador no permite abrir la cámara. Usa la búsqueda manual.");
      setManual(true);
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: "environment" } },   // cámara trasera en el celular
        audio: false,
      });
      streamRef.current = stream;
      pararRef.current = false;
      setEscaneando(true);

      setTimeout(async () => {
        const v = videoRef.current;
        if (!v) return;
        v.srcObject = stream;
        v.setAttribute("playsinline", "true");   // iOS exige esto o abre en pantalla completa
        try { await v.play(); } catch (_) {}
        leerContinuo();
      }, 60);
    } catch (e) {
      console.error("[qr]", e);
      setError(
        e?.name === "NotAllowedError"
          ? "No diste permiso para usar la cámara. Habilítalo en el navegador o busca el activo por su nombre."
          : "No se pudo abrir la cámara. Busca el activo por su nombre."
      );
      setManual(true);
    }
  };

  const leerContinuo = () => {
    const tick = () => {
      if (pararRef.current) return;
      const v = videoRef.current;
      const lienzo = lienzoRef.current;

      if (v && lienzo && v.readyState === v.HAVE_ENOUGH_DATA) {
        // Se analiza a ancho reducido: suficiente para el código y mucho más ágil
        const ancho = 480;
        const alto = Math.round((v.videoHeight / v.videoWidth) * ancho) || 480;
        lienzo.width = ancho;
        lienzo.height = alto;
        const ctx = lienzo.getContext("2d", { willReadFrequently: true });
        ctx.drawImage(v, 0, 0, ancho, alto);
        try {
          const img = ctx.getImageData(0, 0, ancho, alto);
          const codigo = jsQR(img.data, img.width, img.height, { inversionAttempts: "dontInvert" });
          if (codigo?.data) {
            const encontrado = resolver(codigo.data);
            if (encontrado) {
              detener();
              onFound(encontrado);
              return;
            }
            setAviso("Ese código no corresponde a ningún activo de tus sedes.");
          }
        } catch (_) { /* fotograma ilegible: se intenta con el siguiente */ }
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  };

  const buscarManual = () => {
    setError("");
    const encontrado = resolver(value);
    if (encontrado) onFound(encontrado);
    else setError("No se encontró ese activo. Verifica el enlace o el nombre exacto.");
  };

  return (
    <div className="space-y-3">
      {escaneando ? (
        <>
          <div className="relative rounded-md overflow-hidden" style={{ background: COLORS.charcoal }}>
            <video ref={videoRef} playsInline muted autoPlay
              className="w-full" style={{ maxHeight: 340, objectFit: "cover" }} />
            <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
              <div style={{ width: 180, height: 180, border: `3px solid ${COLORS.orange}`, borderRadius: 12 }} />
            </div>
          </div>
          <canvas ref={lienzoRef} className="hidden" />
          <p className="text-xs text-center" style={cSlate}>
            Apunta al código QR pegado en el activo.
          </p>
          {aviso && <p className="text-xs text-center" style={{ color: COLORS.ambar }}>{aviso}</p>}
          <button onClick={detener} className="w-full py-2 rounded-md text-sm font-semibold border"
            style={{ borderColor: COLORS.line, color: COLORS.charcoal }}>
            Cerrar cámara
          </button>
        </>
      ) : (
        <button onClick={abrirCamara}
          className="w-full py-3 rounded-md font-semibold text-sm text-white flex items-center justify-center gap-2"
          style={{ background: COLORS.orange }}>
          <Camera size={16} /> Abrir cámara y escanear
        </button>
      )}

      {error && <p className="text-xs" style={{ color: COLORS.rojo }}>{error}</p>}

      {!manual && !escaneando && (
        <button onClick={() => setManual(true)} className="w-full text-xs font-semibold" style={cSlate}>
          Buscar por nombre o enlace
        </button>
      )}

      {manual && (
        <div className="space-y-2 pt-2 border-t" style={bLine}>
          <p className="text-[11px]" style={cSlate}>
            Escribe el nombre exacto del activo o pega el enlace del QR.
          </p>
          <input value={value} onChange={(e) => setValue(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && buscarManual()}
            placeholder="Enlace del QR o nombre del activo" className={inputCls} style={inputStyle} />
          <button onClick={buscarManual} className="w-full py-2.5 rounded-md font-semibold text-sm text-white"
            style={{ background: COLORS.charcoal }}>
            Buscar activo
          </button>
        </div>
      )}
    </div>
  );
}

/* ============================================================================
   MODAL DE REPORTE  ·  un solo flujo para los tres roles
   ----------------------------------------------------------------------------
   Al reportar una novedad, primero se decide cómo se identifica el activo:
   escaneando su QR o eligiéndolo de las listas. Después, el formulario es el
   mismo en ambos casos. Esto reemplaza el recorrido por fases y activos que
   antes tenía el solicitante, que obligaba a navegar el árbol completo para
   llegar a un botón de reporte.
========================================================================== */
function ModalReportarNovedad({ data, sedes, user, elegirSolicitante, onSubmit, onClose }) {
  const [paso, setPaso] = useState("inicio");   // inicio · qr · manual
  const [ubicacion, setUbicacion] = useState(null);

  const titulo = paso === "qr" ? "Escanear código QR" : "Reportar novedad";

  return (
    <Modal title={titulo} onClose={onClose} wide>
      {paso === "inicio" && (
        <div className="space-y-3">
          <p className="text-xs" style={cSlate}>
            ¿Cómo quieres identificar el activo con la novedad?
          </p>

          <button onClick={() => setPaso("qr")}
            className="w-full flex items-center gap-3 p-3 rounded-md border text-left"
            style={{ borderColor: COLORS.orange, background: `${COLORS.orange}0D` }}>
            <QrCode size={22} color={COLORS.orange} className="shrink-0" />
            <span>
              <span className="text-sm font-semibold block" style={cChar}>Escanear QR</span>
              <span className="text-[11px]" style={cSlate}>
                Apunta la cámara al código pegado en el equipo. Es lo más rápido si estás frente a él.
              </span>
            </span>
          </button>

          <button onClick={() => setPaso("manual")}
            className="w-full flex items-center gap-3 p-3 rounded-md border text-left"
            style={{ borderColor: COLORS.line, background: "white" }}>
            <Layers size={22} color={COLORS.charcoal} className="shrink-0" />
            <span>
              <span className="text-sm font-semibold block" style={cChar}>Elegir de la lista</span>
              <span className="text-[11px]" style={cSlate}>
                Selecciona sede, fase y activo. Útil si el código está dañado o reportas a distancia.
              </span>
            </span>
          </button>
        </div>
      )}

      {paso === "qr" && (
        <div className="space-y-3">
          <BuscadorQR sedes={sedes} onFound={(a) => { setUbicacion(a); setPaso("form"); }} />
          <button onClick={() => setPaso("inicio")} className="w-full text-xs font-semibold" style={cSlate}>
            ← Volver
          </button>
        </div>
      )}

      {paso === "manual" && (
        <FormReportarNovedad
          user={user} sedes={sedes} usuarios={data.usuarios}
          elegirSolicitante={elegirSolicitante}
          onSubmit={onSubmit} onClose={onClose} />
      )}

      {paso === "form" && ubicacion && (
        <FormReportarNovedad
          ubicacion={ubicacion} user={user} sedes={data.sedes} usuarios={data.usuarios}
          elegirSolicitante={elegirSolicitante}
          onSubmit={onSubmit} onClose={onClose} />
      )}
    </Modal>
  );
}

function VistaSolicitante({ data, persist, persistYa, user, onLogout, ultimaSync }) {
  const sede = data.sedes.find((s) => s.id === user.sedeIds[0]);
  const misSedes = sedesVisibles(data, user);
  const misSedeIds = misSedes.map((s) => s.id);
  const pendientes = getPendientes(data).filter((p) => misSedeIds.includes(p.sedeId));
  const [tab, setTab] = useState("dashboard");
  const [mes, setMes] = useState(mesKey(fmtDate(new Date())));
  const [reportar, setReportar] = useState(false);
  const [ubicDirecta, setUbicDirecta] = useState(null);   // llega por el QR escaneado fuera de la app
  const [msg, setMsg] = useState("");

  useEffect(() => {
    if (!sede) return;
    try {
      const p = new URLSearchParams(window.location.search).get("activo");
      if (p) {
        const f = flattenActivos([sede]).find((a) => a.activoId === p);
        if (f) setUbicDirecta(f);   // el QR del activo abre su formulario de una vez
      }
    } catch (_) {}
  }, [sede?.id]);

  if (!sede) {
    return (
      <div className="max-w-sm mx-auto px-4 pt-14 text-center">
        <Empty>Tu usuario no tiene una sede asignada. Contacta al administrador.</Empty>
        <button onClick={onLogout} className="mt-4 text-xs font-semibold" style={cOrange}>Salir</button>
      </div>
    );
  }

  const calificar = (id, patch) => {
    persist((data) => ({ ...data, solicitudes: data.solicitudes.map((x) => (x.id === id ? { ...x, ...patch } : x)) }));
    // Al enviar, la tarjeta sale de "Por calificar": se confirma arriba de la lista
    if (patch.calificacion) {
      const sol = data.solicitudes.find((x) => x.id === id);
      setMsg(`¡Gracias! Tu calificación de ${sol?.codigo || "la solicitud"} fue enviada.`);
      setTimeout(() => setMsg(""), 4000);
    }
  };

  const crearSolicitud = async (ubic, form) => {
    const nueva = {
      id: uid("sol"),
      codigo: "",
      sedeId: sede.id, faseId: ubic.faseId, activoId: ubic.activoId,
      descripcion: form.descripcion, criticidad: form.criticidad || "", area: form.area || "",
      solicitanteId: form.solicitanteId || user.id, ...altaNovedad(form, user, data.usuarios),
      estado: "pendiente",
      /* Se asigna de una vez el técnico de la sede para que la vea en "Mis
         actividades" desde que se reporta. Sigue sin fecha, así que
         permanece en "Sin Programar" hasta que se le agende. */
      tecnicoId: form.area ? "" : (tecnicosDeSede(data.usuarios, sede.id)[0]?.id || ""),
      fechaProgramada: "", fechaCompletada: "",
      foto: "", ...patchFotosSolicitud(form.fotos || []), resolucion: "",
      materiales: [], materialesEstado: "",
      calificacion: 0, comentarioCalif: "",
    };
    setMsg("Enviando…");
    /* Se espera la confirmación real de la base antes de decir "enviada".
       Antes el mensaje salía de inmediato: si el guardado fallaba (señal
       intermitente en campo), el solicitante creía que había quedado
       registrada y la solicitud desaparecía al siguiente refresco. */
    let codigo = "";
    const ok = await persistYa((data) => {
      const n = siguienteNumero(data, "SOL");
      codigo = codigoDe("SOL", n);
      return { ...data, solicitudes: [{ ...nueva, codigo }, ...data.solicitudes], solCounter: n + 1 };
    });
    setMsg(ok
      ? `Solicitud ${codigo} enviada.`
      : "No se pudo enviar: revisa tu conexión y vuelve a intentarlo.");
    setTimeout(() => setMsg(""), ok ? 4000 : 8000);
  };

  const tabs = [
    { id: "dashboard", label: "Dashboard", icon: <BarChart3 size={14} /> },
    { id: "sedes", label: "Sedes", icon: <Building2 size={14} /> },
    { id: "programacion", label: "Programación", icon: <CalendarDays size={14} /> },
    { id: "planual", label: "Plan anual", icon: <CalendarDays size={14} /> },
    { id: "solicitudes", label: "Actividades", icon: <ClipboardList size={14} /> },
  ];

  return (
   <ProveedorDetalle data={data}>
    <div className="w-full max-w-screen-2xl mx-auto px-4 lg:px-8 pb-16">
      <AppHeader user={user} onLogout={onLogout} ultimaSync={ultimaSync} sedesTexto={sede.nombre} />
      <Tabs tabs={tabs} active={tab} onChange={setTab} />

      {tab === "dashboard" && (
        <Dashboard data={data} persist={persist} sedes={[sede]} mes={mes} onMesChange={setMes} mostrarPresupuesto />
      )}

      {tab === "solicitudes" && (
        <div className="mt-4">
          {msg && (
            <div className="mt-3 text-sm rounded-md p-3 flex items-center gap-2" style={{ background: `${COLORS.verde}15`, color: COLORS.verde }}>
              <CheckCircle2 size={16} /> {msg}
            </div>
          )}

          {/* La misma tabla que ve el supervisor en Actividades: sus solicitudes, con valores, calificación (editable), MTTA y MTTR */}
          <VistaActividades data={data} persist={persist} persistYa={persistYa} user={user} rol="cliente" misSedeIds={misSedeIds}
            onActualizarSolicitud={calificar} onReportar={() => setReportar(true)} />
        </div>
      )}

      {tab === "programacion" && (
        <PanelProgramacion data={data} sedes={misSedes} pendientes={pendientes} ocultarCosto verValor
          nota="Vista de solo lectura: aquí puedes consultar lo programado en tu sede, pero no puedes activar ni editar nada." />
      )}

      {tab === "sedes" && (
        <AdminSedes data={{ ...data, sedes: misSedes }} persist={persist} editable={false} />
      )}

      {tab === "planual" && <VistaPlanAnual data={data} sedes={misSedes} />}


      {ubicDirecta && (
        <Modal title="Reportar novedad" onClose={() => setUbicDirecta(null)} wide>
          <FormReportarNovedad ubicacion={ubicDirecta} user={user} sedes={data.sedes}
            onSubmit={(form) => crearSolicitud(ubicDirecta, form)} onClose={() => setUbicDirecta(null)} />
        </Modal>
      )}

      {reportar && (
        <ModalReportarNovedad
          data={data} sedes={[sede]} user={user}
          onSubmit={(form) => crearSolicitud({ sedeId: form.sedeId, faseId: form.faseId, activoId: form.activoId }, form)}
          onClose={() => setReportar(false)} />
      )}
    </div>
   </ProveedorDetalle>
  );
}

/* ============================================================================
   10. VISTA TÉCNICO  (varias sedes: dashboard + pendientes + mis actividades)
   ========================================================================= */

function TarjetaPendiente({ item, sedes, usuarios, onActivar, onPlanificar, ocultarCosto }) {
  const esPrev = item.tipo === "preventivo";
  const esServ = item.tipo === "servicio";
  const tipoColor = tipoMeta(item.tipo).color;
  const dur = DURACION_UNIDADES.find(([v]) => v === item.duracionUnidad)?.[1] || item.duracionUnidad;
  const sem = semaforoDe(item);

  return (
    <div className="border rounded px-1.5 py-1 leading-tight" style={{ borderColor: COLORS.line, borderLeft: `3px solid ${tipoColor}`, background: "white" }}>
      <div className="flex items-center justify-between gap-1 mb-0.5">
        <div className="flex items-center gap-1.5 min-w-0">
          <TipoChip tipo={item.tipo} />
          {item.codigo && <span className="text-[10px] font-bold" style={cChar}>{item.codigo}</span>}
          <Clip item={item} />
        </div>
        <span className="flex items-center gap-1.5 shrink-0">
          <BotonDetalle item={ocultarCosto ? { ...item, ocultarCosto: true } : item} size={12} />
          <Semaforo item={item} />
        </span>
      </div>
      <p className="text-[10.5px] font-semibold leading-tight" style={cChar}>{item.tarea}</p>
      <p className="text-[9px] mt-0.5" style={cSlate}>{ubicacionTexto(sedes, item)}</p>

      <div className="flex items-center gap-1 mt-0.5 flex-wrap">
        <Chip color={sem.color}>{sem.label}</Chip>
        {esPrev && <><Chip>{item.frecuencia}</Chip>{item.duracionValor ? <Chip>~{item.duracionValor} {dur}</Chip> : null}</>}
        {esPrev && item.categoria && <Chip color={COLORS.orange}>{item.categoria}</Chip>}
        {esServ && !ocultarCosto && costoServicio(item) > 0 && <Chip color={COLORS.orange}>{money(costoServicio(item))}</Chip>}
        {esServ && item.estadoServicio && <EstadoChip estado={item.estadoServicio} />}
      </div>

      <p className="text-[9px] mt-0.5" style={cSlate}>
        {esPrev
          ? `Último mantenimiento: ${item.ultimoMantenimiento || "sin registro previo"}`
          : esServ
            ? `${item.proveedor || "Sin proveedor"} · programado ${item.fecha}`
            : `Reportó ${usuarioNombre(usuarios, item.solicitanteId)} · ${item.fecha} ${item.hora}`}
      </p>

      {esServ ? (
        <p className="text-[9px] mt-1.5 rounded px-2 py-1" style={{ background: COLORS.cream, color: COLORS.slate }}>
          Servicio externo — ya programado. Se gestiona desde la pestaña Servicios.
        </p>
      ) : onActivar && (
        <div className="mt-1 flex gap-1">
          <button onClick={onActivar} className="flex-1 text-[10px] font-semibold py-1 rounded" style={{ background: tipoColor, color: "white" }}>
            Programar
          </button>
          {/* Correctivo: materiales antes de agendarlo, para saber su costo */}
          {item.tipo === "correctivo" && onPlanificar && (
            <button onClick={onPlanificar} className="flex-1 text-[10px] font-semibold py-1 rounded border bg-white"
              style={{ borderColor: tipoColor, color: tipoColor }}>
              Planificar{(item.necesidades || []).some((n) => !["cancelado"].includes(n.estado) && !n.noRequerido) ? " ✓" : ""}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

const TIPO_PLURAL = { preventivo: "Preventivos", correctivo: "Correctivos", servicio: "Servicios" };

/* Grupo de un tipo dentro de una sede. Colapsado por defecto para mantener
   la vista corta; se abre solo si tiene actividades urgentes. */
function GrupoTipo({ tipo, items, todosLosSedes, usuarios, onActivar, onPlanificar, ocultarCosto }) {
  const urgentes = items.filter((i) => semaforoDe(i).nivel >= 3).length;
  const [open, setOpen] = useState(false);
  const meta = tipoMeta(tipo);

  return (
    <div className="border rounded-md overflow-hidden" style={{ borderColor: COLORS.line, borderLeft: `3px solid ${meta.color}` }}>
      <button onClick={() => setOpen(!open)} className="w-full flex items-center gap-1.5 px-1.5 py-0.5"
        style={{ background: open ? COLORS.paper : "white" }}>
        {open ? <ChevronDown size={12} color={COLORS.slate} /> : <ChevronRight size={12} color={COLORS.slate} />}
        <span className="text-[9.6px] font-bold uppercase tracking-wide flex-1 text-left" style={{ color: meta.color }}>
          {TIPO_PLURAL[tipo]}
        </span>
        {urgentes > 0 && <Chip color={COLORS.rojo}>{urgentes} urg.</Chip>}
        <Chip color={meta.color}>{items.length}</Chip>
      </button>

      {open && (
        <div className="p-1 space-y-1" style={{ borderTop: `1px solid ${COLORS.line}` }}>
          {ordenarPorUrgencia(items).map((item) => (
            <TarjetaPendiente key={item.key} item={item} sedes={todosLosSedes} usuarios={usuarios}
              onActivar={onActivar ? () => onActivar(item) : null}
              onPlanificar={onPlanificar ? () => onPlanificar(item) : null} ocultarCosto={ocultarCosto} />
          ))}
        </div>
      )}
    </div>
  );
}

function ArbolPendientes({ sedes, todosLosSedes, usuarios, pendientes, onActivar, onPlanificar, ocultarCosto }) {
  const [abiertas, setAbiertas] = useState({});
  const toggle = (id) => setAbiertas((p) => ({ ...p, [id]: !p[id] }));

  return (
    <div className="space-y-1">
      {sedes.map((sede) => {
        const items = pendientes.filter((p) => p.sedeId === sede.id);
        if (items.length === 0) return null;
        const abierta = !!abiertas[sede.id];
        const criticos = items.filter((i) => semaforoDe(i).nivel >= 3).length;

        return (
          <div key={sede.id} className="border rounded-md overflow-hidden" style={cardStyle}>
            <button onClick={() => toggle(sede.id)} className="w-full flex items-center gap-1.5 px-1.5 py-1" style={{ background: abierta ? COLORS.cream : "white" }}>
              {abierta ? <ChevronDown size={12} color={COLORS.charcoal} /> : <ChevronRight size={12} color={COLORS.charcoal} />}
              <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ background: sedeColor(todosLosSedes, sede.id) }} />
              <span className="text-[11px] font-bold flex-1 text-left truncate" style={cChar}>{sede.nombre}</span>
              <span className="flex items-center gap-1 shrink-0">
                {["preventivo", "correctivo", "servicio"].map((t) => {
                  const n = items.filter((i) => i.tipo === t).length;
                  return n > 0 ? <Chip key={t} color={tipoMeta(t).color}>{n}</Chip> : null;
                })}
              </span>
              {criticos > 0 && <Chip color={COLORS.rojo}>{criticos} urg.</Chip>}
            </button>

            {abierta && (
              <div className="p-1 space-y-1" style={{ borderTop: `1px solid ${COLORS.line}` }}>
                {["preventivo", "correctivo", "servicio"].map((tipo) => {
                  const grupo = items.filter((i) => i.tipo === tipo);
                  if (grupo.length === 0) return null;
                  return (
                    <GrupoTipo key={`${sede.id}_${tipo}`} tipo={tipo} items={grupo}
                      todosLosSedes={todosLosSedes} usuarios={usuarios} onActivar={onActivar} onPlanificar={onPlanificar} ocultarCosto={ocultarCosto} />
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
      {pendientes.length === 0 && <Empty>No hay actividades pendientes en estas sedes.</Empty>}
    </div>
  );
}

/* Pasar a servicio, dentro de la tarjeta de un correctivo ya activado
   (programado, en proceso o en espera). Lo pueden hacer el técnico y el
   supervisor: se agrega el detalle del trabajo y la solicitud pasa a ser un
   servicio "Por definir", con su mismo número. */
/* Sello de cierre: fecha y hora de hoy. Si se ejecutó otro día que el
   programado, la orden se reubica en el calendario al día real y el salto
   queda en sus reprogramaciones, así no se pierde la fecha original. */
function selloCierre(item, usuarioId, momento = null) {
  const ahora = new Date();
  // momento: cuándo se hizo de verdad, si el técnico lo registra después
  const hoyStr = momento?.fecha || fmtDate(ahora);
  const p = { fechaCompletada: hoyStr, horaCompletada: momento?.hora || fmtHora(ahora) };
  if (item.fechaProgramada && item.fechaProgramada !== hoyStr) {
    const adelantada = hoyStr < item.fechaProgramada;
    p.fechaProgramada = hoyStr;
    p.reprogramaciones = [...(item.reprogramaciones || []), {
      id: uid("rep"),
      fechaAnterior: item.fechaProgramada,
      fechaNueva: hoyStr,
      estadoAnterior: item.estado,
      estadoNuevo: "completada",
      motivo: adelantada ? "Ejecutada antes de lo programado" : "Ejecutada después de lo programado",
      detalle: "Ajuste automático al cerrar: la fecha programada se igualó al día de ejecución.",
      usuarioId: usuarioId || "",
      sello: `${fmtDate(ahora)} · ${fmtHora(ahora)}`,
      automatico: true,
    }];
  }
  return p;
}

const cantNum = (v) => Number(String(v ?? "").replace(",", ".")) || 0;

/* Cuando el supervisor corrige la fecha de cierre, la reprogramación
   automática que ese cierre dejó ("la fecha programada se igualó al día de
   ejecución") deja de ser cierta: se quita si el trabajo se hizo el día
   programado (o se reabrió la orden) y se actualiza si se hizo otro día. */
function ajustarReprogramacionesAuto(reprogs, cierreAnterior, cierreNuevo) {
  return (reprogs || []).flatMap((r) => {
    if (!r.automatico || r.fechaNueva !== cierreAnterior) return [r];
    if (!cierreNuevo || cierreNuevo === r.fechaAnterior) return [];
    return [{
      ...r, fechaNueva: cierreNuevo,
      motivo: cierreNuevo < r.fechaAnterior ? "Ejecutada antes de lo programado" : "Ejecutada después de lo programado",
    }];
  });
}

/* Fecha y hora de cada actualización de estado (iniciar, avance, reprogramar, en espera, finalizar).
   Viene con la actual y se puede cambiar: a veces el trabajo se registra después de hacerlo. Es la fecha
   que queda en la bitácora, para que siga la línea de tiempo real. null = ahora. */
const ahoraMomento = () => { const a = new Date(); return { fecha: fmtDate(a), hora: fmtHora(a) }; };
const claveMomento = (m) => `${m.fecha} ${m.hora}`;
// El momento es válido si no es futuro ni anterior al mínimo ("AAAA-MM-DD HH:MM")
const momentoOk = (m, minimo) => {
  if (!m) return true;
  if (!m.fecha || !m.hora) return false;
  const k = claveMomento(m);
  return k <= claveMomento(ahoraMomento()) && (!minimo || k >= minimo);
};
function MomentoRegistro({ valor, onChange, minimo, etiqueta = "Fecha y hora del registro", tiempo }) {
  const efectivo = valor || ahoraMomento();
  const ok = momentoOk(valor, minimo);
  const campo = "border rounded-md px-1.5 py-1 text-xs bg-white";
  return (
    <div className="rounded-md px-2 py-1.5 space-y-1" style={{ background: COLORS.cream }}
      title="Es la fecha y hora que queda en la bitácora. Cámbiala si ya lo hiciste y lo registras después. El tiempo es solo lo que trabajaste; las esperas no cuentan.">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[9px] font-semibold uppercase tracking-wide" style={cSlate}>
          {etiqueta}{tiempo ? ` · Tiempo trabajado (min)${tiempo.requerido ? " *" : ""}` : ""}
        </span>
        {valor && <button type="button" onClick={() => onChange(null)} className="text-[10px] font-semibold" style={cOrange}>Usar ahora</button>}
      </div>
      <div className="flex gap-1.5 items-center">
        <input type="date" value={efectivo.fecha} min={minimo ? minimo.slice(0, 10) : undefined} max={fmtDate(new Date())}
          onChange={(e) => onChange({ ...efectivo, fecha: e.target.value })}
          className={`flex-1 min-w-0 ${campo}`} style={inputStyle} />
        <input type="time" value={efectivo.hora} onChange={(e) => onChange({ ...efectivo, hora: e.target.value })}
          className={`w-[88px] ${campo}`} style={inputStyle} />
        {tiempo && (
          <input type="number" min="0" step="5" inputMode="numeric" value={tiempo.valor} onChange={(e) => tiempo.onChange(e.target.value)}
            placeholder="min" aria-label="Tiempo trabajado en minutos" className={`w-16 ${campo}`} style={inputStyle} />
        )}
      </div>
      {tiempo && (tiempo.sugerido > 0 || tiempo.acumulado > 0) && (
        <p className="text-[10px] flex items-center gap-2 flex-wrap" style={cSlate}>
          {tiempo.sugerido > 0 && (
            <button type="button" onClick={() => tiempo.onChange(String(tiempo.sugerido))} className="font-semibold" style={cOrange}>
              Usar {fmtMin(tiempo.sugerido)} (desde el último registro)
            </button>
          )}
          {tiempo.acumulado > 0 && <span>Llevas {fmtMin(tiempo.acumulado)} en esta orden</span>}
        </p>
      )}
      {!ok && (
        <p className="text-[10px]" style={{ color: COLORS.rojo }}>
          {minimo && claveMomento(efectivo) < minimo
            ? `No puede ser anterior a ${fmtDMY(minimo.slice(0, 10))} ${minimo.slice(11)}.`
            : "No puede ser posterior a la fecha y hora actuales."}
        </p>
      )}
    </div>
  );
}

/* Motivos para dejar una orden en espera (la falta de material tiene su
   propia opción, porque además genera el pedido de compra). */
const MOTIVOS_ESPERA = [
  "Decisión del cliente",
  "Sin acceso al área",
  "Falta de personal o herramienta",
  "Otro",
];
// Lo que se ve en la etiqueta de estado: "En espera · cliente"
const MOTIVO_CORTO = {
  "Decisión del cliente": "cliente",
  "Sin acceso al área": "acceso",
  "Falta de personal o herramienta": "personal",
  "Trabajo largo, continúa otro día": "continúa",
  "Otro": "otro",
};

/* Estados de un pedido de material. Lo gestiona el supervisor desde
   Bodega → Pendientes de compra. */
const ESTADOS_NECESIDAD = {
  /* Material de la bodega de la sede destinado a la orden: no se compra ni
     se descuenta todavía; se propone y descuenta al finalizar. */
  por_usar: { label: "Por usar (bodega)", color: "#2E7D5B" },
  usado: { label: "Usado", color: COLORS.verde },
  pendiente: { label: "Pendiente", color: COLORS.orange },
  comprado: { label: "Comprado", color: "#3B6EA5" },
  entregado: { label: "Entregado", color: COLORS.verde },
  cancelado: { label: "Cancelado", color: COLORS.slate },
};

/* Registrar avance: la única forma en que el técnico mueve una orden.
   Cada registro queda en el registro de la orden con fecha, autor y
   etiqueta, y es lo que cambia el estado:
     · Avance           → En proceso (también retoma una orden en espera)
     · Requiere material→ En espera + pedido en Pendientes de compra
     · Requiere servicio→ solo correctivos: pasa a Servicios
     · En espera        → En espera con su motivo
     · Finalizar        → Completada; el texto queda como resolución
   Material y espera aceptan una fecha nueva, que se guarda como
   reprogramación. El supervisor, además, puede dejar una corrección. */
function RegistrarAvance({ item, data, acciones, stock, supervisor, onFinalizada, soloPlanificar }) {
  const esPrev = item.tipo === "preventivo";
  // Programada: primero hay que iniciarla; después se registra lo que pasa
  /* soloPlanificar: desde Programación, antes de agendar la orden. Solo se
     arma la lista de materiales; la orden no cambia de estado ni de fecha. */
  const porIniciar = item.estado === "programada" && !soloPlanificar;
  const enCurso = ["en_proceso", "espera"].includes(item.estado);
  const tipos = soloPlanificar ? ["material"] : [
    ...(enCurso ? ["avance", "continua", "espera", "finalizada"] : []),
    ...(supervisor ? ["correccion"] : []),
  ];
  const corrige = supervisor;
  const [tipo, setTipo] = useState(soloPlanificar ? "material" : "");
  /* Notas en curso: lo que el técnico va escribiendo se guarda solo (en el equipo al instante y en la orden poco
     después) y se conserva aunque cierre el popup o recargue, hasta que lo registre en la bitácora. */
  const llaveBorrador = `borrador-bitacora:${item.id}`;
  const [texto, setTextoRaw] = useState(() => {
    try { return localStorage.getItem(llaveBorrador) ?? (item.borrador || ""); } catch { return item.borrador || ""; }
  });
  const [estBorrador, setEstBorrador] = useState("");
  const temporizador = useRef(null);
  const ultimoTexto = useRef(texto);
  const guardarBorrador = (v) => {
    clearTimeout(temporizador.current); temporizador.current = null;
    if ((item.borrador || "") !== v) acciones.updateActividad(item, { borrador: v }, { sinRegistro: true });
    setEstBorrador(v ? "guardado" : "");
  };
  const setTexto = (v) => {
    setTextoRaw(v); ultimoTexto.current = v;
    try { if (v) localStorage.setItem(llaveBorrador, v); else localStorage.removeItem(llaveBorrador); } catch { /* sin almacenamiento: queda solo en la orden */ }
    setEstBorrador("guardando");
    clearTimeout(temporizador.current);
    temporizador.current = setTimeout(() => guardarBorrador(v), 900);
  };
  // Al cerrar el popup (o recargar) lo pendiente se guarda de una vez
  useEffect(() => {
    const guardarPendiente = () => { if (temporizador.current) { clearTimeout(temporizador.current); temporizador.current = null; acciones.updateActividad(item, { borrador: ultimoTexto.current }, { sinRegistro: true }); } };
    document.addEventListener("visibilitychange", guardarPendiente);
    return () => { document.removeEventListener("visibilitychange", guardarPendiente); guardarPendiente(); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const bloqueNotas = (placeholder) => (
    <div>
      <textarea value={texto} onChange={(e) => setTexto(e.target.value)} rows={2} placeholder={placeholder}
        className={`${inputCls} resize-none bg-white`} style={inputStyle} />
      {texto && <p className="text-[10px] text-right mt-0.5" style={cSlate}>{estBorrador === "guardando" ? "Guardando…" : "Borrador guardado"}</p>}
    </div>
  );
  const [materiales, setMateriales] = useState([]);
  const [motivo, setMotivo] = useState(MOTIVOS_ESPERA[0]);
  const [nuevaFecha, setNuevaFecha] = useState("");
  const [confirmar, setConfirmar] = useState(false);
  const [enviando, setEnviando] = useState(false);
  const [hecho, setHecho] = useState("");
  // Material de bodega que se descuenta al finalizar
  // Servicios de la orden que se confirman como realizados al finalizar
  const [servOk, setServOk] = useState([]);
  // Cierre definitivo o paliativo (funciona, pero falta la solución de fondo)
  const [paliativa, setPaliativa] = useState(false);
  // Requiere servicio: lo realizado en la visita y cómo queda la orden
  const [obsServ, setObsServ] = useState("");
  const [modoServ, setModoServ] = useState("espera");
  // Pedidos que el técnico marca "Ya no se necesita" para poder finalizar
  const [noReq, setNoReq] = useState([]);
  const [sinUsar, setSinUsar] = useState([]);   // materiales de bodega que el técnico desmarca en el aviso (aún no los usó)
  const [falta, setFalta] = useState("");
  // Fecha y hora de cada actualización de estado (null = ahora): iniciar, y avance / reprogramar / en espera / finalizar
  const [momIni, setMomIni] = useState(null);
  const [mom, setMom] = useState(null);
  const [minTrab, setMinTrab] = useState("");   // tiempo trabajado en esta actualización (minutos), lo digita el técnico
  // Nada puede ocurrir antes de que exista la orden, ni (salvo iniciar) antes de que se inicie
  // Los correctivos no pueden empezar antes de reportarse; un preventivo sí puede registrarse después de realizado (el técnico no lo activó a tiempo)
  const minCreacion = item.tipo === "correctivo" && item.fecha ? `${item.fecha} ${item.hora || "00:00"}` : "";
  const minInicio = item.fechaInicio ? `${item.fechaInicio} ${item.horaInicio || "00:00"}` : minCreacion;
  /* Quien reportó la novedad y también la atiende puede iniciarla antes de la hora del reporte (la registró después
     de hacerla): la fecha del reporte se mueve a ese inicio. */
  const minIniciar = item.solicitanteId && item.solicitanteId === acciones.usuario?.id ? "" : minCreacion;
  const mueveReporte = !!momIni?.fecha && !!momIni?.hora && !!minCreacion && !minIniciar && claveMomento(momIni) < minCreacion;
  const momIniOk = momentoOk(momIni, minIniciar);
  const momOk = momentoOk(mom, minInicio);

  const iniciar = async () => {
    if (!momIniOk) return;
    setEnviando(true);
    try {
      const cuando = momIni || ahoraMomento();
      const que = item.tipo === "servicio" ? "el servicio" : esPrev ? "la orden de trabajo" : "la revisión de la orden";
      await acciones.updateActividad(item, {
        estado: "en_proceso",
        ...(item.fechaInicio ? {} : { fechaInicio: cuando.fecha, horaInicio: cuando.hora }),
        ...(mueveReporte ? { fecha: cuando.fecha, hora: cuando.hora, observaciones: moverCreacion(item.observaciones, cuando.fecha, cuando.hora) } : {}),
      }, { comentario: { texto: `Se inicia ${que} ${item.codigo || ""}`.trim(), etiqueta: "inicio", momento: momIni || undefined } });
      setMomIni(null);
    } finally {
      setEnviando(false);
    }
  };

  if (porIniciar) {
    return (
      <div className="rounded-md p-2.5 space-y-2" style={{ background: `${COLORS.orange}0D`, border: `1px solid ${COLORS.orange}33` }}>
        <MomentoRegistro valor={momIni} onChange={setMomIni} minimo={minIniciar} etiqueta="Fecha y hora de inicio" />
        {mueveReporte && momIniOk && <p className="text-[10px]" style={{ color: COLORS.ambar }}>Es anterior al reporte: la fecha del reporte pasará a ser esta.</p>}
        <button type="button" onClick={iniciar} disabled={enviando || !momIniOk}
          className="w-full py-2.5 rounded-md text-sm font-semibold text-white disabled:opacity-40" style={{ background: COLORS.orange }}>
          Iniciar orden
        </button>
        {bloqueNotas("Notas de la orden: se guardan solas hasta que las registres")}
      </div>
    );
  }

  if (!tipos.length) {
    return item.estado === "pendiente" && !corrige ? (
      <p className="text-[11px] rounded-md p-2" style={{ background: COLORS.cream, color: COLORS.slate }}>
        Agenda una fecha para empezar a registrar el trabajo de esta orden.
      </p>
    ) : null;
  }

  // Bodega de la sede: con existencias se usa; sin existencias se pide
  const conStock = stock.filter((a) => Number(a.cantidad) > 0);
  /* Catálogo para "Requiere material": el kardex de TODAS las sedes (por
     nombre) menos lo que esta sede sí tiene, más lo que ya está pedido en
     otras órdenes aunque no esté en el kardex. Así se repite el mismo nombre
     y se ve si ya hay un pedido en curso. */
  const pedidosAbiertos = necesidadesDe(data || {}, null).filter(({ n, orden }) =>
    ["pendiente", "comprado", "por_usar"].includes(n.estado) && !n.noRequerido && orden.id !== item.id);
  // Cantidad de un artículo de bodega ya planificada (por usar) en órdenes abiertas
  const planificadoDe = (stockId) => necesidadesDe(data || {}, null)
    .filter(({ n, orden }) => n.stockId === stockId && n.estado === "por_usar" && !n.noRequerido && orden.estado !== "completada")
    .reduce((a, { n }) => a + (Number(n.cantidad) || 0), 0);
  const pedidosDe = (nombre) => {
    const k = claveArticulo(nombre || "");
    const ps = pedidosAbiertos.filter(({ n }) => claveArticulo(n.nombre) === k);
    if (!ps.length) return "";
    const codigos = [...new Set(ps.map(({ orden }) => orden.codigo))];
    return `También solicitado en: ${codigos.slice(0, 3).join(", ")}${codigos.length > 3 ? "…" : ""} (${ps.map(({ n }) => ESTADOS_NECESIDAD[n.estado].label.toLowerCase()).filter((v, i, a) => a.indexOf(v) === i).join(" / ")})`;
  };
  const sinExistencias = (() => {
    const grupos = new Map();
    ((data && data.stock) || stock).forEach((a) => {
      const k = claveArticulo(a.nombre);
      const g = grupos.get(k) || { nombre: a.nombre, unidad: a.unidad || "u", enSede: null, otras: 0, sku: "" };
      if (a.sku && !g.sku) g.sku = a.sku;
      if (a.sedeId === item.sedeId) g.enSede = a; else g.otras += Number(a.cantidad) || 0;
      grupos.set(k, g);
    });
    const lista = [];
    grupos.forEach((g, k) => {
      /* Disponible en esta sede = existencias menos lo ya planificado de
         bodega en órdenes abiertas (no se reserva: solo se descuenta al
         finalizar). Lo que no alcance se manda a comprar al registrar. */
      const hay = g.enSede ? Number(g.enSede.cantidad) || 0 : 0;
      const plan = g.enSede ? planificadoDe(g.enSede.id) : 0;
      const disp = Math.max(0, hay - plan);
      const u = g.enSede?.unidad || g.unidad || "u";
      const ped = pedidosDe(g.nombre);
      lista.push({
        id: g.enSede ? g.enSede.id : `kdx:${k}`, stockId: g.enSede ? g.enSede.id : "", kardex: true,
        nombre: g.enSede ? g.enSede.nombre : g.nombre, unidad: u, cantidad: 0, sku: g.sku,
        disp,
        detalle: [hay > 0 ? `Disponible ${disp} ${u}${plan > 0 ? ` (hay ${hay}, ${plan} planificado)` : ""}`
          : g.otras > 0 ? `Sin stock aquí · ${g.otras} ${g.unidad} en otras sedes` : "Sin stock", ped].filter(Boolean).join(" · "),
        _orden: disp > 0 ? 1 : 0,
      });
    });
    // Primero lo que falta en esta sede; después lo que hay en su bodega
    lista.sort((a, b) => (a._orden || 0) - (b._orden || 0));
    // Pedidos en curso de material que no está en el kardex
    pedidosAbiertos.forEach(({ n }) => {
      const k = claveArticulo(n.nombre);
      if (grupos.has(k) || lista.some((x) => x.id === `ped:${k}`)) return;
      lista.push({ id: `ped:${k}`, stockId: "", kardex: false, nombre: n.nombre, unidad: n.unidad || "u", cantidad: 0, detalle: pedidosDe(n.nombre) });
    });
    return lista;
  })();
  // Material pedido que aún no llega: la orden no se puede finalizar
  const sinEntregar = (item.necesidades || []).filter((n) => ["pendiente", "comprado"].includes(n.estado) && !n.noRequerido);
  const checklistPend = esPrev ? avanceChecklist(item.checklist).pendientes : 0;
  /* Planificar: de lo que se necesita, lo disponible en bodega queda por usar
     (se descuenta al finalizar) y solo lo que falta va a compra. */
  const mats = materiales.filter((m) => (m.nombre || "").trim()).map((m) => {
    const q = cantNum(m.cantidad || 1) || 1;
    const usar = Math.min(q, Math.max(0, Number(m.disp) || 0));
    return { ...m, usar, comprar: Math.round((q - usar) * 1000) / 1000 };
  });
  const conFecha = !soloPlanificar && (tipo === "material" || tipo === "espera" || tipo === "continua");
  const fechaActual = item.fechaProgramada || "";
  const cambiaFecha = conFecha && nuevaFecha && nuevaFecha !== fechaActual;
  const hoyStr = fmtDate(new Date());

  // Material usado de bodega: se puede cargar en cualquier registro de trabajo
  // Solo al finalizar: ahí se confirman los materiales y servicios de la lista de la orden
  const conUsados = !soloPlanificar && ["avance", "continua", "espera", "finalizada"].includes(tipo);
  const serviciosFinal = lineasDe(item).filter((l) => !["rechazada", "ejecutado"].includes(l.estado));
  // Al finalizar se descuenta de bodega lo planificado de la orden que ya está en el kardex; se agrega o se quita desde "Materiales"
  /* En un avance, espera o reprogramación solo se ofrece lo que ya está en la bodega (por usar o ya entregado);
     al finalizar, además, lo planificado del kardex. Lo ya descontado no se vuelve a descontar. */
  const usados = conUsados ? (item.necesidades || [])
    .filter((n) => n.stockId && n.estado !== "cancelado" && !n.noRequerido && !n.consumido && conStock.some((a) => a.id === n.stockId)
      && (tipo === "finalizada" || ["por_usar", "entregado"].includes(n.estado)))
    .map((n) => ({ necId: n.id, stockId: n.stockId, cantidad: String(n.cantidad || 1), usar: !sinUsar.includes(n.id) })) : [];
  const consumosSel = conUsados ? usados
    .filter((u) => u.usar && cantNum(u.cantidad) > 0)
    .map((u) => ({ art: stock.find((a) => a.id === u.stockId), cantidad: cantNum(u.cantidad), necId: u.necId }))
    .filter((c) => c.art) : [];
  const minutosTrab = Math.max(0, Math.round(Number(minTrab) || 0));
  /* Ayuda para llenar el tiempo: lo transcurrido desde el último registro de trabajo (o el inicio) hasta el
     momento de este registro. Es solo una sugerencia; el técnico digita lo que de verdad trabajó. */
  const sugeridoMin = (() => {
    const ref = [aMs(item.fechaInicio, item.horaInicio),
      ...leerRegistro(item.observaciones).filter((e) => ["Inicio", "Avance", "Reprogramada"].includes(e.etiqueta)).map((e) => msDeRegistro(e.fecha))]
      .filter((x) => x != null).sort((a, b) => b - a)[0];
    const fin = mom?.fecha ? aMs(mom.fecha, mom.hora) : new Date().getTime();
    if (ref == null || fin == null || fin <= ref) return 0;
    return Math.min(Math.round((fin - ref) / 60000 / 5) * 5, 600);
  })();
  const valido = !!tipo && !enviando && (
    tipo === "material" ? mats.length > 0
    : tipo === "finalizada" ? !!texto.trim() && checklistPend === 0 && momOk && minutosTrab > 0
      && sinEntregar.every((n) => noReq.includes(n.id)) && (!paliativa || !!falta.trim())
    : tipo === "avance" ? !!texto.trim() && momOk
    // Reprogramar: qué se hizo / qué falta y la fecha en que se sigue
    : tipo === "continua" ? !!texto.trim() && !!nuevaFecha && nuevaFecha >= hoyStr && momOk
    : tipo === "servicio" ? !!texto.trim() && !!obsServ.trim()
    : tipo === "espera" ? !!texto.trim() && momOk
    : !!texto.trim());
  // Pedidos de la orden que se cargan ahora: quedan entregados y consumidos
  const opcionesConsumo = () => {
    const necCargadas = new Set(consumosSel.map((c) => c.necId).filter(Boolean));
    return {
      consumos: consumosSel,
      ...(necCargadas.size ? { mapNecesidades: (n) => (necCargadas.has(n.id)
        ? { ...n, consumido: true, ...(n.estado === "por_usar" ? { estado: "usado", fechaEstado: fmtDate(new Date()), horaEstado: fmtHora(new Date()) }
          : ["pendiente", "comprado"].includes(n.estado) ? { estado: "entregado", fechaEstado: fmtDate(new Date()), horaEstado: fmtHora(new Date()) } : {}) }
        : n) } : {}),
    };
  };

  const limpiar = (msg) => {
    setTipo(""); setTexto(""); setMateriales([]); setMotivo(MOTIVOS_ESPERA[0]);
    setNuevaFecha(""); setConfirmar(false); setServOk([]); setPaliativa(false); setFalta(""); setNoReq([]); setSinUsar([]);
    setObsServ(""); setModoServ("espera"); setHecho(msg); setMom(null); setMinTrab("");
    setTimeout(() => setHecho(""), 2500);
  };

  const registrar = async () => {
    if (!valido) return;
    if ((tipo === "finalizada" || (conUsados && usados.length > 0)) && !confirmar) { setConfirmar(true); return; }
    setEnviando(true);
    const usuarioId = acciones.usuario?.id || "";
    const t = texto.trim();
    try {
      if (tipo === "servicio") {
        /* Se crea la orden de servicio con el detalle requerido. El correctivo
           queda En espera · servicio, o cerrado como paliativo hasta el servicio. */
        const obs = obsServ.trim();
        const paliativo = modoServ === "paliativa";
        const patch = paliativo
          ? { estado: "completada", ...selloCierre(item, usuarioId), cierre: "paliativo", motivoEspera: "",
            pendienteDefinitivo: t, resolucion: `Reparación paliativa: ${obs}. Pendiente con servicio: ${t}` }
          : { estado: "espera", motivoEspera: "servicio" };
        await acciones.updateActividad(item, patch, {
          comentario: { texto: `${obs} · Servicio requerido: ${t}`, etiqueta: paliativo ? "paliativa" : "servicio" },
          servicio: { detalle: t },
        });
        if (paliativo) { limpiar(""); onFinalizada?.(); } else limpiar("Orden de servicio creada: queda en espera del servicio");
        return;
      }
      if (tipo === "correccion") {
        await acciones.updateActividad(item, {}, { sinRegistro: true, comentario: { texto: t, etiqueta: "correccion" } });
        limpiar("Corrección anotada");
        return;
      }
      if (tipo === "finalizada") {
        const patch = { estado: "completada", ...selloCierre(item, usuarioId, mom) };
        if (paliativa) { patch.cierre = "paliativo"; patch.pendienteDefinitivo = falta.trim(); }
        /* Material pedido que ya no se necesita: si no se compró, el pedido
           se cancela; si ya se compró, sigue en Pendientes de compra para
           ingresarlo a bodega, pero deja de frenar la orden. */
        const ejecutados = serviciosFinal.filter((l) => servOk.includes(l.id) && l.estado === "aprobada");
        const sinEjecutar = serviciosFinal.filter((l) => !ejecutados.includes(l));
        if (serviciosFinal.length) patch.serviciosReq = lineasDe(item).map((l) => (ejecutados.includes(l) ? { ...l, estado: "ejecutado", ejecutadoEn: fmtDate(new Date()) } : l));
        const notaServ = serviciosFinal.length
          ? ` · Servicios ejecutados: ${ejecutados.length ? ejecutados.map((l) => `${l.tipo} (${l.detalle})`).join("; ") : "ninguno"}${sinEjecutar.length ? ` · sin ejecutar: ${sinEjecutar.map((l) => `${l.tipo} (${l.detalle})`).join("; ")}` : ""}`
          : "";
        const dejados = sinEntregar.filter((n) => noReq.includes(n.id));
        const notaMat = dejados.length
          ? ` · Pedidos anulados: ${dejados.map((n) => `${textoNecesidad(n)}${n.estado === "comprado" ? " (ya comprado, pasa a bodega)" : ""}`).join("; ")}`
          : "";
        const conc = opcionesConsumo();
        const mapCons = conc.mapNecesidades || ((n) => n);
        const ahoraNR = new Date();
        conc.mapNecesidades = (n) => {
          const m = mapCons(n);
          // Destinado de bodega y no usado al cerrar: se libera (no se descuenta)
          if (m.estado === "por_usar" && !m.consumido) return { ...m, estado: "cancelado", noRequerido: true, fechaEstado: fmtDate(ahoraNR), horaEstado: fmtHora(ahoraNR), actualizadoPor: usuarioId };
          if (!noReq.includes(n.id) || m.consumido) return m;
          return m.estado === "pendiente"
            ? { ...m, estado: "cancelado", noRequerido: true, fechaEstado: fmtDate(ahoraNR), horaEstado: fmtHora(ahoraNR), actualizadoPor: usuarioId }
            : { ...m, noRequerido: true };
        };
        await acciones.updateActividad(item, patch, {
          comentario: paliativa
            ? { texto: `${t} · Falta para la solución definitiva: ${falta.trim()}${notaMat}${notaServ}`, etiqueta: "paliativa", momento: mom || undefined, minutos: minutosTrab }
            : { texto: `${t}${notaMat}${notaServ}`, etiqueta: "finalizada", momento: mom || undefined, minutos: minutosTrab },
          ...(paliativa ? { derivar: { pendiente: falta.trim() } } : {}),
          ...conc,
        });
        limpiar("");
        onFinalizada?.();
        return;
      }
      /* Avance y Reprogramar dejan la orden En proceso (el trabajo es del
         técnico), salvo que haya material pedido sin entregar: entonces
         sigue "En espera · material" hasta que llegue. */
      const esperaMaterial = (tipo === "avance" || tipo === "continua") && sinEntregar.length > 0;
      // Requiere material solo de bodega (nada que comprar): la orden no queda en espera
      const soloBodega = tipo === "material" && mats.every((m) => m.comprar <= 0) && sinEntregar.length === 0;
      const estadoNuevo = ((tipo === "avance" || tipo === "continua") && !esperaMaterial) || soloBodega ? "en_proceso" : "espera";
      const patch = item.estado === estadoNuevo ? {} : { estado: estadoNuevo };
      patch.motivoEspera = soloBodega ? "" : tipo === "material" || esperaMaterial ? "material" : tipo === "espera" ? MOTIVO_CORTO[motivo] || "" : "";
      const motivoFinal = tipo === "material" ? "Falta de repuesto o material"
        : esperaMaterial && tipo === "continua" ? "Falta de repuesto o material (aún no llega)"
        : tipo === "continua" ? "Trabajo no terminado, continúa otro día" : motivo;
      if (cambiaFecha) {
        patch.fechaProgramada = nuevaFecha;
        patch.reprogramaciones = [...(item.reprogramaciones || []), {
          id: uid("rep"),
          fechaAnterior: fechaActual, fechaNueva: nuevaFecha,
          estadoAnterior: item.estado, estadoNuevo,
          motivo: motivoFinal, detalle: t,
          usuarioId, sello: mom ? `${mom.fecha} · ${mom.hora}` : `${fmtDate(new Date())} · ${fmtHora(new Date())}`,
        }];
      }
      const cuerpo = tipo === "material" ? t   // los materiales se ven en la orden; a la bitácora va solo la nota escrita
        : tipo === "espera" ? `${motivo}${t ? `: ${t}` : ""}`
        : tipo === "continua" ? `Sigue el ${fmtDMY(nuevaFecha)}: ${t}` : t;
      const necesidades = tipo === "material" ? mats.flatMap((m) => {
        const base = {
          nombre: m.nombre.trim(), unidad: (m.unidad || "u").trim(), stockId: m.stockId || "", kardex: !!(m.stockId || m.kardex),
          fecha: fmtDate(new Date()), hora: fmtHora(new Date()), usuarioId,
        };
        return [
          ...(m.usar > 0 ? [{ ...base, id: uid("nec"), cantidad: m.usar, estado: "por_usar" }] : []),
          ...(m.comprar > 0 ? [{ ...base, id: uid("nec"), cantidad: m.comprar, estado: "pendiente" }] : []),
        ];
      }) : undefined;
      const conc = opcionesConsumo();
      if (necesidades && conc.mapNecesidades) {
        // Los pedidos nuevos no se tocan; solo los que se cargan ahora
        const m = conc.mapNecesidades;
        conc.mapNecesidades = (n) => (necesidades.some((x) => x.id === n.id) ? n : m(n));
      }
      // Planificar antes de agendar: la orden no cambia de estado ni de fecha
      await acciones.updateActividad(item, soloPlanificar ? {} : patch, {
        comentario: cuerpo ? { texto: cuerpo, etiqueta: tipo === "material" ? "" : tipo, momento: ["avance", "continua", "espera"].includes(tipo) ? (mom || undefined) : undefined,
          minutos: ["avance", "continua"].includes(tipo) ? minutosTrab : 0 } : null, necesidades, ...conc,
      });
      if (soloPlanificar) { limpiar(""); onFinalizada?.(); return; }
      limpiar(tipo === "material" ? (soloBodega ? "Planificado de bodega: se descuenta al finalizar"
        : "Planificado: lo que falta quedó en Pendientes de compra")
        : tipo === "continua" ? `Reagendada para el ${fmtDMY(nuevaFecha)}` : "Registrado en la orden");
    } finally {
      setEnviando(false);
    }
  };

  /* Al elegir Finalizar se proponen los materiales pedidos en la orden que
     están en el kardex (y no se cancelaron ni se cargaron ya). */
  const proponerUsados = () => {
    setServOk(lineasDe(item).filter((l) => l.estado === "aprobada").map((l) => l.id));
  };
  const boton = (k) => {
    const e = ETIQUETAS_REGISTRO[k];
    const on = tipo === k;
    return (
      <button key={k} type="button" onClick={() => { setTipo(on ? "" : k); setConfirmar(false); if (!on && k === "finalizada") proponerUsados(); }}
        className="text-[11px] font-semibold px-2.5 py-1.5 rounded-md"
        style={on ? { background: e.color, color: "white" } : { border: `1px solid ${COLORS.line}`, color: COLORS.charcoal, background: "white" }}>
        {k === "finalizada" ? "Finalizar" : k === "continua" ? "Reprogramar" : e.label}
      </button>
    );
  };

  const placeholder = {
    avance: "Qué se hizo hoy, qué se encontró, qué falta…",
    continua: "Qué se alcanzó a hacer hoy y qué falta para terminar…",
    material: "Para qué se necesita (opcional)…",
    servicio: "Detalle del servicio requerido, cantidades aproximadas, etc.",
    espera: "Detalle del motivo…",
    finalizada: esPrev ? "Observación de cierre: cómo quedó el equipo, novedades…" : "Qué se hizo para resolverlo…",
    correccion: "Qué se corrige y por qué…",
  }[tipo] || "";

  return (
    <div className="rounded-md p-2.5 space-y-2" style={{ background: `${COLORS.orange}0D`, border: `1px solid ${COLORS.orange}33` }}>
      <p className="text-[11px] font-semibold uppercase tracking-wide" style={cChar}>{soloPlanificar ? "Agregar material a la orden" : "Registrar en la bitácora"}</p>
      {!soloPlanificar && <div className="flex gap-1 flex-wrap">{tipos.map(boton)}</div>}

      {tipo === "material" && (
        <>
          <ListaMateriales materiales={materiales} onChange={setMateriales} pedidosDe={pedidosDe}
            stock={sinExistencias} textoBoton="Buscar en el kardex o escribir el material…" />
        </>
      )}
      {tipo === "espera" && (
        <select value={motivo} onChange={(e) => setMotivo(e.target.value)} className={inputCls} style={inputStyle}>
          {MOTIVOS_ESPERA.map((m) => <option key={m} value={m}>{m}</option>)}
        </select>
      )}
      {tipo === "servicio" && (
        <p className="text-[11px] font-semibold" style={cChar}>Detalle específicamente el servicio requerido</p>
      )}
      {conUsados && serviciosFinal.length > 0 && (
        <div className="rounded-md p-2 space-y-1.5 bg-white border" style={bLine}>
          <p className="text-[10px] font-semibold uppercase tracking-wide" style={cSlate}>Servicios realizados</p>
          {serviciosFinal.map((l) => {
            const aprobado = l.estado === "aprobada";
            return (
              <label key={l.id} className="flex items-center gap-1.5 text-left" style={{ opacity: aprobado ? 1 : 0.6 }}>
                <input type="checkbox" disabled={!aprobado} checked={aprobado && servOk.includes(l.id)} className="shrink-0"
                  onChange={(e) => setServOk(e.target.checked ? [...servOk, l.id] : servOk.filter((x) => x !== l.id))} />
                <span className="flex-1 min-w-0 text-xs break-words" style={cChar}>
                  <b>{l.tipo}</b> · {l.detalle} <span className="text-[10px]" style={cSlate}>· {l.cantidad} {l.unidad}</span>
                </span>
                <Chip color={(ESTADOS[l.estado] || ESTADOS.por_valorar).color}>{aprobado ? "Aprobado" : `${(ESTADOS[l.estado] || ESTADOS.por_valorar).label} · sin aprobar`}</Chip>
              </label>
            );
          })}
        </div>
      )}
      {tipo === "finalizada" && (
        <div className="space-y-1.5">
          <div className="grid grid-cols-2 gap-1 p-1 rounded-md bg-white border" style={bLine}>
            {[[false, "Definitiva"], [true, "Paliativa"]].map(([v, l]) => (
              <button key={l} type="button" onClick={() => { setPaliativa(v); setConfirmar(false); }}
                className="py-1.5 rounded text-[11px] font-semibold"
                style={paliativa === v ? { background: v ? COLORS.ambar : COLORS.verde, color: "white" } : { color: COLORS.slate }}>
                Reparación {l.toLowerCase()}
              </button>
            ))}
          </div>
        </div>
      )}
      {tipo === "finalizada" && sinEntregar.length > 0 && (
        <div className="rounded-md p-2 text-[11px] space-y-1.5" style={{ background: `${COLORS.rojo}0D` }}>
          <p className="font-semibold" style={{ color: COLORS.rojo }}>Hay material pedido que aún no se entrega.</p>
          <p style={cSlate}>
            Para finalizar, espera a que llegue o anula los pedidos que ya no hacen falta (por ejemplo, si encontraste otra solución).
          </p>
          {sinEntregar.map((n) => {
            const on = noReq.includes(n.id);
            return (
              <div key={n.id} className="flex items-center justify-between gap-2 rounded-md bg-white border px-2 py-1.5" style={bLine}>
                <span className="min-w-0 text-left">
                  <span style={{ ...cChar, textDecoration: on ? "line-through" : "none" }}>
                    {textoNecesidad(n)} <span style={cSlate}>· {ESTADOS_NECESIDAD[n.estado].label.toLowerCase()}</span>
                  </span>
                  {on && (
                    <span className="block text-[10px]" style={cSlate}>
                      {n.estado === "comprado" ? "Ya comprado: el supervisor lo ingresa a bodega." : "El pedido queda anulado."}
                    </span>
                  )}
                </span>
                <button type="button" onClick={() => setNoReq(on ? noReq.filter((x) => x !== n.id) : [...noReq, n.id])}
                  className="shrink-0 text-[10px] font-semibold px-2 py-1 rounded-md border"
                  style={on ? { background: COLORS.slate, borderColor: COLORS.slate, color: "white" } : { borderColor: COLORS.line, color: COLORS.charcoal }}>
                  {on ? "Anulado ✓" : "Anular pedido"}
                </button>
              </div>
            );
          })}
        </div>
      )}
      {tipo === "finalizada" && checklistPend > 0 && (
        <p className="text-[11px] font-semibold" style={{ color: COLORS.rojo }}>
          Falta marcar {checklistPend} {checklistPend === 1 ? "punto" : "puntos"} del checklist para finalizar.
        </p>
      )}
      {bloqueNotas(tipo ? placeholder : "Notas de la orden: se guardan solas hasta que las registres")}
      {tipo === "servicio" && (
        <>
          <Field label="Observación de lo realizado">
            <textarea value={obsServ} onChange={(e) => setObsServ(e.target.value)} rows={2}
              placeholder="Qué se revisó o se hizo en la visita…"
              className={`${inputCls} resize-none bg-white`} style={inputStyle} />
          </Field>
          <div className="grid grid-cols-2 gap-1 p-1 rounded-md bg-white border" style={bLine}>
            {[["espera", "Queda en espera del servicio", "#7B5EA7"], ["paliativa", "Paliativa hasta el servicio", COLORS.ambar]].map(([v, l, c]) => (
              <button key={v} type="button" onClick={() => setModoServ(v)}
                className="py-1.5 px-1 rounded text-[11px] font-semibold leading-tight"
                style={modoServ === v ? { background: c, color: "white" } : { color: COLORS.slate }}>
                {l}
              </button>
            ))}
          </div>
        </>
      )}
      {tipo === "finalizada" && paliativa && (
        <Field label="¿Qué falta para la solución definitiva?">
          <textarea value={falta} onChange={(e) => setFalta(e.target.value)} rows={2}
            placeholder="Ej. Cambiar el grifo completo"
            className={`${inputCls} resize-none bg-white`} style={inputStyle} />
        </Field>
      )}
      {["avance", "continua", "espera", "finalizada"].includes(tipo) && (
        <MomentoRegistro valor={mom} onChange={(m) => { setMom(m); setConfirmar(false); }} minimo={minInicio}
          tiempo={tipo === "espera" ? undefined : { valor: minTrab, onChange: setMinTrab, sugerido: sugeridoMin, requerido: tipo === "finalizada", acumulado: minutosTrabajadosDe(item) }} />
      )}
      {(tipo === "continua" || tipo === "avance") && sinEntregar.length > 0 ? (
        <p className="text-[11px] rounded-md p-2" style={{ background: `${COLORS.ambar}14`, color: COLORS.charcoal }}>
          Hay material pedido que aún no llega ({sinEntregar.map((n) => textoNecesidad(n)).join("; ")}): la orden
          seguirá <b>En espera · material</b>{tipo === "continua" ? " y pasa en el calendario a la nueva fecha" : ""}.
        </p>
      ) : tipo === "continua" && (
        <p className="text-[11px]" style={cSlate}>
          La orden sigue <b>En proceso</b> (no es una espera) y pasa en el calendario al día en que la vas a continuar.
        </p>
      )}
      {conFecha && (
        <Field label={tipo === "continua" ? "¿Qué día continúas?" : "Nueva fecha (opcional)"}
          hint={`Programada: ${fechaActual || "—"}. ${tipo === "continua" ? "Queda como reprogramación." : "Si la cambias, queda como reprogramación."}`}>
          <input type="date" value={nuevaFecha} min={tipo === "continua" ? hoyStr : undefined} onChange={(e) => setNuevaFecha(e.target.value)}
            className="w-full border rounded-md px-2 py-2 text-sm bg-white" style={inputStyle} />
        </Field>
      )}
      {confirmar && (() => {
        const hechos = (item.consumos || []).map((c) => `${c.nombre} × ${c.cantidad} ${c.unidad || "u"}`);
        const final = tipo === "finalizada";
        const hayAlgo = hechos.length > 0 || usados.length > 0;
        return (
          <div className="rounded-md p-2 text-[11px] text-left space-y-1.5" style={{ background: hayAlgo || !final ? COLORS.cream : `${COLORS.ambar}1F`, color: COLORS.charcoal }}>
            {usados.length > 0 && (
              <>
                <p><b>{final ? "Se finalizará la orden y se descontarán de bodega:" : "¿Usaste estos materiales de bodega? Se descontarán ahora:"}</b></p>
                {usados.map((u) => {
                  const art = stock.find((a) => a.id === u.stockId);
                  const n = (item.necesidades || []).find((x) => x.id === u.necId);
                  return art && (
                    <label key={u.necId} className="flex items-center gap-1.5">
                      <input type="checkbox" checked={u.usar} onChange={(e) => setSinUsar(e.target.checked ? sinUsar.filter((x) => x !== u.necId) : [...sinUsar, u.necId])} />
                      <span style={{ opacity: u.usar ? 1 : 0.5 }}>{art.nombre} × {u.cantidad} {art.unidad}</span>
                      {n && cantNum(u.cantidad) > art.cantidad && u.usar && <span style={{ color: COLORS.ambar }}>· en bodega solo hay {art.cantidad}</span>}
                    </label>
                  );
                })}
              </>
            )}
            {hechos.length > 0 && <p style={cSlate}>Ya descontados antes: {hechos.join("; ")}.</p>}
            {final && !hayAlgo && <p><b>Esta orden no tiene materiales.</b> ¿Seguro que quieres finalizarla sin materiales?</p>}
            {final && paliativa && <p>Se creará una orden correctiva nueva para la solución definitiva.</p>}
          </div>
        );
      })()}
      {tipo && (
        confirmar ? (
          <div className="flex gap-1.5">
            <button type="button" onClick={() => setConfirmar(false)} className="flex-1 py-2 rounded-md text-xs font-semibold border bg-white"
              style={{ borderColor: COLORS.line, color: COLORS.charcoal }}>
              Cancelar
            </button>
            <button type="button" onClick={registrar} disabled={enviando}
              className="flex-1 py-2 rounded-md text-xs font-semibold text-white disabled:opacity-40" style={{ background: COLORS.verde }}>
              {tipo !== "finalizada" ? "Confirmar y registrar" : consumosSel.length || (item.consumos || []).length ? "Sí, finalizar" : "Sí, finalizar sin materiales"}
            </button>
          </div>
        ) : (
          <button type="button" onClick={registrar} disabled={!valido}
            className="w-full py-2 rounded-md text-xs font-semibold text-white disabled:opacity-40"
            style={{ background: tipo === "finalizada" && paliativa ? COLORS.ambar : ETIQUETAS_REGISTRO[tipo].color }}>
            {tipo === "finalizada" ? (paliativa ? "Cerrar como paliativa" : "Finalizar orden")
              : tipo === "servicio" ? "Crear orden de servicio" : tipo === "continua" ? "Reprogramar" : "Registrar"}
          </button>
        )
      )}
      {hecho && (
        <p className="text-[11px] font-semibold flex items-center gap-1" style={{ color: COLORS.verde }}>
          <CheckCircle2 size={12} /> {hecho}
        </p>
      )}
    </div>
  );
}

/* Pasar una solicitud a infraestructura (o devolverla a mantenimiento).
   Lo ya usado, comprado o ejecutado se queda y cuenta en costos; lo pendiente
   por usar, por comprar o por ejecutar se cancela y sale de Pendientes de compra. */
function BloqueInfra({ item, acciones, supervisor }) {
  const [confirmar, setConfirmar] = useState(false);
  const [trabajando, setTrabajando] = useState(false);
  const enInfra = esInfra(item);
  const pendMat = (item.necesidades || []).filter((n) => ["pendiente", "por_usar"].includes(n.estado) && !n.consumido && !n.noRequerido);
  const pendSrv = lineasDe(item).filter((l) => !["ejecutado", "rechazada"].includes(l.estado));
  const pasar = async () => {
    setTrabajando(true);
    const ahora = new Date();
    const cancelaNec = (n) => (pendMat.some((p) => p.id === n.id)
      ? { ...n, estado: "cancelado", noRequerido: true, fechaEstado: fmtDate(ahora), horaEstado: fmtHora(ahora), actualizadoPor: acciones.usuario?.id || "" } : n);
    const resumen = [
      pendMat.length ? `material cancelado: ${pendMat.map(textoNecesidad).join("; ")}` : "",
      pendSrv.length ? `servicios cancelados: ${pendSrv.map((l) => `${l.tipo} (${l.detalle})`).join("; ")}` : "",
    ].filter(Boolean).join(" · ");
    await acciones.updateActividad(item, {
      area: "infraestructura",
      ...(pendSrv.length ? { serviciosReq: lineasDe(item).map((l) => (pendSrv.includes(l) ? { ...l, estado: "rechazada", motivoRechazo: "Pasada a infraestructura" } : l)) } : {}),
    }, {
      sinRegistro: true,
      mapNecesidades: cancelaNec,
      comentario: { texto: `Pasa a infraestructura${resumen ? ` · ${resumen}` : ""}`, etiqueta: "infra" },
    });
    setTrabajando(false); setConfirmar(false);
  };
  const devolver = async () => {
    setTrabajando(true);
    await acciones.updateActividad(item, { area: "" }, { sinRegistro: true, comentario: { texto: "Vuelve a mantenimiento", etiqueta: "infra" } });
    setTrabajando(false); setConfirmar(false);
  };
  if (enInfra) {
    return (
      <div className="rounded-md p-2.5 flex items-center justify-between gap-2" style={{ background: "#7B5EA71A" }}>
        <span className="text-[11px] min-w-0" style={{ color: "#7B5EA7" }}>
          <b>Infraestructura</b> · no suma en los indicadores de tiempo
        </span>
        {supervisor && (
          <button disabled={trabajando} onClick={devolver} className="shrink-0 text-[11px] font-semibold px-2 py-1 rounded-md border bg-white disabled:opacity-40"
            style={{ borderColor: "#7B5EA7", color: "#7B5EA7" }}>Devolver a mantenimiento</button>
        )}
      </div>
    );
  }
  if (item.tipo !== "correctivo" || item.estado === "completada") return null;
  if (!confirmar) {
    return (
      <button onClick={() => setConfirmar(true)} className="w-full text-xs font-semibold py-2 rounded-md border bg-white"
        style={{ borderColor: "#7B5EA7", color: "#7B5EA7" }}>
        Pasar a infraestructura
      </button>
    );
  }
  return (
    <div className="rounded-md p-2.5 space-y-1.5" style={{ background: "#7B5EA70D" }}>
      <p className="text-[11px]" style={cChar}>
        Deja de contar en MTBF, MTTR y MTTA. Lo ya usado queda en costos.
        {(pendMat.length > 0 || pendSrv.length > 0) && " Se cancela lo pendiente:"}
      </p>
      {pendMat.length > 0 && <p className="text-[11px]" style={cSlate}>Material: {pendMat.map(textoNecesidad).join("; ")}</p>}
      {pendSrv.length > 0 && <p className="text-[11px]" style={cSlate}>Servicios: {pendSrv.map((l) => `${l.tipo} (${l.detalle})`).join("; ")}</p>}
      <div className="flex gap-1.5">
        <button onClick={() => setConfirmar(false)} className="flex-1 py-1.5 rounded-md text-[11px] font-semibold border bg-white" style={{ borderColor: COLORS.line, color: COLORS.charcoal }}>Cancelar</button>
        <button disabled={trabajando} onClick={pasar} className="flex-1 py-1.5 rounded-md text-[11px] font-semibold text-white disabled:opacity-40" style={{ background: "#7B5EA7" }}>
          {trabajando ? "Guardando…" : "Sí, pasar"}
        </button>
      </div>
    </div>
  );
}

function TarjetaActividad({ item, data, acciones, rol = "tecnico", abiertoInicial, permitirReasignar, onCompletada }) {
  const [open, setOpen] = useState(!!abiertoInicial);
  // El estado solo lo cambia a mano el supervisor (corrección); el técnico
  // lo mueve con "Registrar avance"
  const [estadoForm, setEstado] = useState(item.estado);
  const [tecnicoId, setTecnicoId] = useState(item.tecnicoId || "");
  const [durValor, setDurValor] = useState(item.duracionValor ?? "");
  const [durUnidad, setDurUnidad] = useState(item.duracionUnidad || "minutos");
  const [guardado, setGuardado] = useState(null);
  const [reprogramar, setReprogramar] = useState(false);
  const [confirmarBorrado, setConfirmarBorrado] = useState(false);
  const esPrev = item.tipo === "preventivo";
  const esServ = item.tipo === "servicio";
  const esCorr = item.tipo === "correctivo";

  /* El supervisor puede corregir cualquier dato directamente sobre la tarjeta.
     Es lo que permite arreglar registros capturados a destiempo —sin señal en
     sitio, cargados al día siguiente— sin salir de la orden. */
  /* El supervisor trabaja la orden igual que el técnico (el estado lo
     mueve la bitácora). Con "Corregir datos" abre el modo corrección para
     arreglar estado, fechas, ubicación, textos o el propio registro. */
  const esSupervisor = rol === "admin";
  const [corrigiendo, setCorrigiendo] = useState(false);
  const corrige = esSupervisor && corrigiendo;
  const [txt, setTxt] = useState(esServ ? item.trabajo || "" : esPrev ? item.tarea || "" : item.descripcion || "");
  const [detalle, setDetalle] = useState(item.detalle || "");
  const [criticidad, setCriticidad] = useState(item.criticidad || "");
  const [solicitanteId, setSolicitanteId] = useState(item.solicitanteId || "");
  const [sedeId, setSedeId] = useState(item.sedeId || "");
  const [faseId, setFaseId] = useState(item.faseId || "");
  const [activoId, setActivoId] = useState(item.activoId || "");
  // En un servicio "fecha" es la programada; el reporte está en fechaReporte/horaReporte
  const [fecha, setFecha] = useState((esServ ? item.fechaReporte : item.fecha) || "");
  const [hora, setHora] = useState((esServ ? item.horaReporte : item.hora) || "");
  const [fProg, setFProg] = useState((esServ ? item.fecha : item.fechaProgramada) || "");
  const [fCompl, setFCompl] = useState(item.fechaCompletada || "");
  const [hCompl, setHCompl] = useState(item.horaCompletada || "");
  const [fIni, setFIni] = useState(item.fechaInicio || "");
  const [hIni, setHIni] = useState(item.horaInicio || "");
  const [proveedor, setProveedor] = useState(item.proveedor || "");
  const [presu, setPresu] = useState(item.presupuesto ?? "");
  const [presuAp, setPresuAp] = useState(item.presupuestoAprobado ?? "");
  const [calif, setCalif] = useState(item.calificacion || 0);
  // El admin ajusta el tiempo estimado desde cualquier vista, no solo al activar
  const puedeEditarTiempo = rol === "admin" && !esServ;
  // Reprogramar está disponible mientras la actividad siga abierta
  // La fecha de un servicio solo la mueve el supervisor
  const puedeReprogramar = ESTADOS_ABIERTOS.includes(item.estado) && !(esServ && rol !== "admin")
    // Ya iniciada, se reprograma desde la bitácora (deja lo hecho y lo que falta);
    // el supervisor además puede mover la fecha en "Corregir datos"
    && item.estado === "programada";
  const stockSede = (data.stock || []).filter((x) => x.sedeId === item.sedeId);

  /* Si el registro cambia (otro usuario, o la misma persona con "Reprogramar",
     "Avance"…), el formulario se pone al día. Con la tarjeta abierta solo se
     actualiza lo que la persona no ha tocado: así un campo viejo (la fecha o el
     estado de antes de reprogramar) no se vuelve a guardar por error. */
  const formAnterior = useRef(null);
  useEffect(() => {
    const nuevo = {
      estado: item.estado, tecnicoId: item.tecnicoId || "",
      durValor: item.duracionValor ?? "", durUnidad: item.duracionUnidad || "minutos",
      txt: esServ ? item.trabajo || "" : esPrev ? item.tarea || "" : item.descripcion || "",
      detalle: item.detalle || "", criticidad: item.criticidad || "", solicitanteId: item.solicitanteId || "",
      sedeId: item.sedeId || "", faseId: item.faseId || "", activoId: item.activoId || "",
      fecha: (esServ ? item.fechaReporte : item.fecha) || "", hora: (esServ ? item.horaReporte : item.hora) || "",
      fProg: (esServ ? item.fecha : item.fechaProgramada) || "",
      fCompl: item.fechaCompletada || "", hCompl: item.horaCompletada || "",
      fIni: item.fechaInicio || "", hIni: item.horaInicio || "",
      proveedor: item.proveedor || "", presu: item.presupuesto ?? "", presuAp: item.presupuestoAprobado ?? "", calif: item.calificacion || 0,
    };
    const poner = {
      estado: setEstado, tecnicoId: setTecnicoId, durValor: setDurValor, durUnidad: setDurUnidad,
      txt: setTxt, detalle: setDetalle, criticidad: setCriticidad, solicitanteId: setSolicitanteId,
      sedeId: setSedeId, faseId: setFaseId, activoId: setActivoId, fecha: setFecha, hora: setHora, fProg: setFProg,
      fCompl: setFCompl, hCompl: setHCompl, fIni: setFIni, hIni: setHIni,
      proveedor: setProveedor, presu: setPresu, presuAp: setPresuAp, calif: setCalif,
    };
    const previo = formAnterior.current;
    Object.keys(nuevo).forEach((k) => {
      poner[k]((v) => (!open || !previo || String(v ?? "") === String(previo[k] ?? "") ? nuevo[k] : v));
    });
    formAnterior.current = nuevo;
  }, [item, open]); // eslint-disable-line react-hooks/exhaustive-deps

  const [confirmarCierre, setConfirmarCierre] = useState(false);

  const guardar = async () => {
    // Para el técnico el estado es el guardado: lo cambia "Registrar avance"
    const estado = corrige ? estadoForm : item.estado;
    // Marcar como completada es irreversible en la práctica: se pide confirmar
    if (estado === "completada" && item.estado !== "completada" && !confirmarCierre) {
      setConfirmarCierre(true);
      return;
    }
    setConfirmarCierre(false);
    setGuardado("guardando");
    /* El técnico agenda sus pendientes desde Actividades: al guardar con
       fecha, la actividad pasa sola a Programada. El supervisor hace lo mismo
       dentro del modo corrección, que guarda la fecha por su propia vía. */
    const agendaTecnico = !corrige && !permitirReasignar && !esServ && !esInfra(item) && item.estado === "pendiente";

    /* Red de seguridad: una actividad sin fecha programada no puede quedar
       en Programada / En proceso / En espera — sería un estado imposible que
       la deja invisible (ni en el calendario ni en Sin Programar). */
    const fProgFinal = (corrige || agendaTecnico) ? fProg : (esServ ? item.fecha : item.fechaProgramada);
    const estadoSeguro = !fProgFinal && estado !== "completada" ? "pendiente"
      : (agendaTecnico && fProg && estado === "pendiente") ? "programada"
      : estado;

    const patch = { estado: estadoSeguro };
    if (agendaTecnico) patch.fechaProgramada = fProg;
    if (permitirReasignar) patch.tecnicoId = tecnicoId;
    if (puedeEditarTiempo) {
      patch.duracionValor = Number(durValor) || 0;
      patch.duracionUnidad = durUnidad;
    }

    // Correcciones del supervisor sobre los datos de la orden
    if (corrige) {
      patch.sedeId = sedeId; patch.faseId = faseId; patch.activoId = activoId;
      if (esServ) {
        patch.trabajo = txt; patch.detalle = detalle; patch.proveedor = proveedor;
        patch.presupuesto = Number(presu) || 0;
        patch.presupuestoAprobado = presuAp === "" ? null : Number(presuAp);
        patch.fecha = fProg;
        patch.fechaReporte = fecha; patch.horaReporte = hora;
      } else if (esPrev) {
        patch.tarea = txt;
        patch.fechaProgramada = fProg;
      } else {
        patch.descripcion = txt; patch.criticidad = criticidad;
        patch.solicitanteId = solicitanteId; patch.calificacion = Number(calif) || 0;
        patch.fecha = fecha; patch.hora = hora;
        patch.fechaProgramada = fProg;
        /* Si se corrige la fecha de reporte, la línea "Solicitud creada" de la bitácora
           se mueve a esa fecha para que la línea de tiempo coincida. */
        if (fecha && hora && (fecha !== item.fecha || hora !== item.hora)) {
          patch.observaciones = moverCreacion(item.observaciones, fecha, hora);
        }
      }
      patch.fechaCompletada = fCompl;
      patch.horaCompletada = hCompl;
      if (fIni || item.fechaInicio) { patch.fechaInicio = fIni; patch.horaInicio = hIni; }
    }
    /* Sello de cierre. Al completar se graban fecha y hora automáticamente y
       la actividad se reubica en el calendario al día en que realmente se
       hizo, para que la carga del día programado deje de contarla. El salto
       queda registrado en la bitácora, así no se pierde la fecha original. */
    if (estado === "completada") {
      // Si el supervisor escribió la fecha de cierre, esa manda sobre el sello automático
      if (!item.fechaCompletada && !patch.fechaCompletada) Object.assign(patch, selloCierre(item, acciones.usuario?.id));
    } else if (item.fechaCompletada) {
      patch.fechaCompletada = "";
      patch.horaCompletada = "";
    }
    // Corregir la fecha de cierre deshace la reprogramación automática que dejó el cierre anterior
    if (corrige && item.fechaCompletada && patch.fechaCompletada !== item.fechaCompletada
      && (item.reprogramaciones || []).some((r) => r.automatico)) {
      patch.reprogramaciones = ajustarReprogramacionesAuto(patch.reprogramaciones || item.reprogramaciones, item.fechaCompletada, patch.fechaCompletada);
    }
    /* El supervisor corrige registros de captura, así que sus cambios de datos
       no se anotan en el historial. Los movimientos del técnico sí. */
    /* Los dos guardados deben ir en orden: si se disparan a la vez, ambos
       parten del mismo "item" viejo y el segundo pisa al primero — por eso el
       estado "completada" no quedaba guardado al primer intento. */
    await acciones.updateActividad(item, patch, { sinRegistro: corrige });
    /* Al completarla se sale de la tarea: se cierra la ventana que la
       contiene o, si está en una lista, se pliega la tarjeta. */
    if (patch.estado === "completada" && item.estado !== "completada") {
      setGuardado(null);
      if (onCompletada) onCompletada(); else setOpen(false);
      return;
    }
    setGuardado("ok");
    setTimeout(() => setGuardado(null), 2500);
  };

  // Registrar consumo descuenta bodega y guarda el valor en la actividad
  const registrarConsumo = (art, cantidad) => {
    acciones.consumirStock(item, art, cantidad);
  };
  const quitarConsumo = (c) => {
    acciones.devolverStock(item, c);
  };

  /* Hay cambios sin guardar si CUALQUIER campo del formulario difiere de lo
     almacenado. Antes solo se miraban 5 campos, así que al corregir la
     descripción, la ubicación, las fechas o el proveedor el botón de guardar
     no aparecía y el cambio se perdía al cerrar la tarjeta. */
  const dif = (valorForm, valorItem) => String(valorForm ?? "") !== String(valorItem ?? "");
  const sinGuardar =
    (corrige && dif(estadoForm, item.estado)) ||
    (permitirReasignar && dif(tecnicoId, item.tecnicoId)) ||
    (!corrige && !permitirReasignar && !esServ && item.estado === "pendiente" && dif(fProg, item.fechaProgramada)) ||
    (puedeEditarTiempo && (dif(durValor, item.duracionValor) || dif(durUnidad, item.duracionUnidad || "minutos"))) ||
    (corrige && (
      dif(txt, esServ ? item.trabajo : esPrev ? item.tarea : item.descripcion) ||
      dif(detalle, item.detalle) ||
      dif(criticidad, item.criticidad) ||
      dif(solicitanteId, item.solicitanteId) ||
      dif(sedeId, item.sedeId) ||
      dif(faseId, item.faseId) ||
      dif(activoId, item.activoId) ||
      dif(fecha, esServ ? item.fechaReporte : item.fecha) ||
      dif(hora, esServ ? item.horaReporte : item.hora) ||
      dif(fProg, esServ ? item.fecha : item.fechaProgramada) ||
      dif(fCompl, item.fechaCompletada) ||
      dif(hCompl, item.horaCompletada) ||
      dif(fIni, item.fechaInicio) ||
      dif(hIni, item.horaInicio) ||
      dif(proveedor, item.proveedor) ||
      dif(presu, item.presupuesto) ||
      dif(presuAp, item.presupuestoAprobado) ||
      dif(calif, item.calificacion || 0)
    ));

  return (
    <div className="border rounded-md" style={{ borderColor: COLORS.line, borderLeft: `3px solid ${tipoMeta(item.tipo).color}`, background: "white" }}>
      <button onClick={() => setOpen(!open)} className="w-full flex items-center justify-between p-2.5 text-left gap-2">
        <div className="flex items-start gap-2.5 min-w-0">
          {open ? <ChevronDown size={16} color={COLORS.slate} className="mt-0.5 shrink-0" /> : <ChevronRight size={16} color={COLORS.slate} className="mt-0.5 shrink-0" />}
          <div className="min-w-0">
            <div className="flex items-center gap-1.5 flex-wrap">
              <TipoChip tipo={item.tipo} />
              <span className="text-[10px] font-bold" style={cChar}>{item.codigo}</span>
              <Clip item={item} />
              {item.criticidad && <Chip color={CRITICIDAD[item.criticidad].color}>{CRITICIDAD[item.criticidad].label}</Chip>}
              {item.cierre === "paliativo" && <Chip color={COLORS.ambar}>Paliativa{item.derivadaCodigo ? ` → ${item.derivadaCodigo}` : ""}</Chip>}
              {item.origenCodigo && <Chip color={COLORS.ambar}>Definitiva de {item.origenCodigo}</Chip>}
              {item.servicioCodigo && (() => {
                const rech = (data.servicios || []).find((x) => x.id === item.servicioId)?.estado === "rechazada";
                return <Chip color={rech ? COLORS.rojo : "#7B5EA7"}>Servicio {item.servicioCodigo}{rech ? " · rechazado" : ""}</Chip>;
              })()}
            </div>
            <p className="font-semibold text-sm mt-0.5 truncate" style={cChar}>{item.tarea}</p>
            <p className="text-xs truncate" style={cSlate}>{ubicacionTexto(data.sedes, item)}</p>
          </div>
        </div>
        <span className="flex items-center gap-2 shrink-0">
          <EstadoChip estado={item.estado} motivo={item.motivoEspera} />
          <BotonDetalle item={item} />
        </span>
      </button>

      {open && (
        <div className="px-2.5 pb-2.5 space-y-2 border-t pt-2" style={bLine}>
          {esSupervisor && (
            <div className="flex justify-end">
              <button type="button" onClick={() => setCorrigiendo(!corrigiendo)}
                className="flex items-center gap-1 text-[11px] font-semibold px-2.5 py-1 rounded-md border"
                style={corrigiendo ? { background: COLORS.rojo, borderColor: COLORS.rojo, color: "white" } : { borderColor: COLORS.line, color: COLORS.charcoal }}>
                <Pencil size={11} /> {corrigiendo ? "Salir de corrección" : "Corregir datos"}
              </button>
            </div>
          )}
          {!corrige ? (
            <p className="text-xs" style={cSlate}>
              Programada: {item.fechaProgramada || "—"}
              {Number(item.duracionValor) > 0 ? ` · Tiempo estimado: ${cargaTexto(minutosDe(item))}` : ""}
              {!esPrev && item.solicitanteId ? ` · Solicitó: ${usuarioNombre(data.usuarios, item.solicitanteId)}` : ""}
              {!esServ && !permitirReasignar && item.tecnicoId ? ` · Responsable: ${usuarioNombre(data.usuarios, item.tecnicoId)}` : ""}
            </p>
          ) : (
            <>
              <Field label="Ubicación" hint="Muévela si se reportó en el lugar equivocado.">
                <div className="space-y-1.5">
                  <select value={sedeId} onChange={(e) => { setSedeId(e.target.value); setFaseId(""); setActivoId(""); }}
                    className="w-full border rounded-md px-2 py-1.5 text-xs" style={inputStyle}>
                    {data.sedes.map((x) => <option key={x.id} value={x.id}>{x.nombre}</option>)}
                  </select>
                  <div className="grid grid-cols-2 gap-1.5">
                    <select value={faseId} onChange={(e) => { setFaseId(e.target.value); setActivoId(""); }}
                      className="w-full border rounded-md px-2 py-1.5 text-xs" style={inputStyle}>
                      <option value="">Fase…</option>
                      {(data.sedes.find((x) => x.id === sedeId)?.fases || []).map((x) => (
                        <option key={x.id} value={x.id}>{x.nombre}</option>
                      ))}
                    </select>
                    <select value={activoId} onChange={(e) => setActivoId(e.target.value)}
                      className="w-full border rounded-md px-2 py-1.5 text-xs" style={inputStyle}>
                      <option value="">Activo…</option>
                      {(data.sedes.find((x) => x.id === sedeId)?.fases.find((x) => x.id === faseId)?.activos || []).map((x) => (
                        <option key={x.id} value={x.id}>{x.nombre}</option>
                      ))}
                    </select>
                  </div>
                </div>
              </Field>

              <div className="grid grid-cols-2 gap-2">
                {!esPrev && (
                  <Field label={esServ ? "Fecha de solicitud" : "Fecha de reporte"}>
                    <div className="flex gap-1.5">
                      <input type="date" value={fecha} onChange={(e) => setFecha(e.target.value)}
                        className="flex-1 min-w-0 border rounded-md px-1.5 py-1.5 text-xs" style={inputStyle} />
                      <input type="time" value={hora} onChange={(e) => setHora(e.target.value)}
                        className="w-20 border rounded-md px-1.5 py-1.5 text-xs" style={inputStyle} />
                    </div>
                  </Field>
                )}
                <Field label="Fecha programada"
                  hint="Al poner fecha, la actividad pasa a Programada; si la borras, vuelve a Sin Programar.">
                  <input type="date" value={fProg}
                    onChange={(e) => {
                      const v = e.target.value;
                      setFProg(v);
                      /* El estado sigue a la fecha: sin fecha no puede estar
                         programada, y al asignarla no tiene sentido dejarla
                         como Sin Programar. Solo se ajusta si el estado aún
                         no avanzó más allá (en proceso, espera, completada). */
                      if (!v) setEstado("pendiente");
                      else if (estadoForm === "pendiente") setEstado("programada");
                    }}
                    className="w-full border rounded-md px-2 py-1.5 text-xs" style={inputStyle} />
                </Field>
              </div>

              <Field label="Fecha y hora de inicio" hint="Corrígela si se inició antes de registrarlo en la app.">
                <div className="flex gap-1.5">
                  <input type="date" value={fIni} min={fecha || undefined} max={fCompl || undefined}
                    onChange={(e) => setFIni(e.target.value)}
                    className="flex-1 min-w-0 border rounded-md px-1.5 py-1.5 text-xs" style={inputStyle} />
                  <input type="time" value={hIni} onChange={(e) => setHIni(e.target.value)}
                    className="w-20 border rounded-md px-1.5 py-1.5 text-xs" style={inputStyle} />
                </div>
              </Field>
              <Field label="Fecha y hora de ejecución" hint="Corrígela si el trabajo se hizo antes de registrarlo.">
                <div className="flex gap-1.5">
                  {/* min impide, desde el propio calendario, cerrar antes de
                      abrir. Sin esto un año mal tecleado (2023 por 2026) se
                      guardaba sin aviso y descuadraba los acumulados. */}
                  <input type="date" value={fCompl} min={fecha || fProg || undefined}
                    onChange={(e) => setFCompl(e.target.value)}
                    className="flex-1 min-w-0 border rounded-md px-1.5 py-1.5 text-xs" style={inputStyle} />
                  <input type="time" value={hCompl} onChange={(e) => setHCompl(e.target.value)}
                    className="w-20 border rounded-md px-1.5 py-1.5 text-xs" style={inputStyle} />
                </div>
              </Field>

              {/* Los preventivos no tienen fecha de reporte: se comparan contra
                  su fecha programada. Antes solo se validaban los correctivos. */}
              {(fecha || fProg) && fCompl && fCompl < (fecha || fProg) && (
                <p className="text-[10px]" style={{ color: COLORS.rojo }}>
                  La ejecución es anterior {fecha ? "al reporte" : "a la fecha programada"}: revisa el año, suele ser un error de tecleo.
                </p>
              )}
              {fCompl && estadoForm !== "completada" && (
                <p className="text-[10px]" style={{ color: COLORS.ambar }}>
                  Hay fecha de ejecución pero el estado no es Completada.
                </p>
              )}
            </>
          )}

          {/* El responsable solo se reasigna desde Programación (rol admin);
              el técnico lo ve de solo lectura para saber a quién le toca. */}
          {!esServ && (permitirReasignar ? (
            <Field label="Responsable">
              <select value={tecnicoId} onChange={(e) => setTecnicoId(e.target.value)}
                className="w-full border rounded-md px-2 py-2 text-sm" style={inputStyle}>
                <option value="">Sin asignar</option>
                {tecnicosDeSede(data.usuarios, item.sedeId).map((t) => (
                  <option key={t.id} value={t.id}>{t.nombre}</option>
                ))}
              </select>
            </Field>
          ) : null)}

          {/* El técnico puede ponerle fecha a sus pendientes desde aquí; al
              guardar pasa a Programada. Es el mismo efecto que activarla en
              Programación, sin tener que salir de la actividad. */}
          {!permitirReasignar && !esServ && !esInfra(item) && item.estado === "pendiente" && (
            <Field label="Fecha programada" hint="Al guardar con fecha, la actividad pasa a Programada.">
              <input type="date" value={fProg} onChange={(e) => setFProg(e.target.value)}
                className="w-full border rounded-md px-2 py-2 text-sm" style={inputStyle} />
            </Field>
          )}

          {/* Tiempo estimado: editable por el admin en cualquier vista */}
          {puedeEditarTiempo && (
            <Field label="Tiempo estimado"
              hint="Alimenta la carga diaria del calendario. Puedes ajustarlo mientras la actividad siga abierta.">
              <div className="flex items-center gap-1.5">
                <input type="number" min="0" value={durValor} onChange={(e) => setDurValor(e.target.value)}
                  placeholder="0" className="w-20 border rounded-md px-2 py-2 text-sm outline-none" style={inputStyle} />
                <select value={durUnidad} onChange={(e) => setDurUnidad(e.target.value)}
                  className="border rounded-md px-2 py-2 text-sm" style={inputStyle}>
                  {DURACION_UNIDADES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
                {Number(durValor) > 0 && (
                  <span className="text-[11px]" style={cSlate}>
                    = {cargaTexto(minutosDe({ duracionValor: durValor, duracionUnidad: durUnidad }))}
                  </span>
                )}
              </div>
            </Field>
          )}

          {item.fechaCompletada && (
            <div className="rounded-md p-2.5 flex items-center justify-between gap-2 flex-wrap" style={{ background: `${COLORS.verde}12` }}>
              <span className="text-[11px]" style={cChar}>
                <CheckCircle2 size={11} style={{ display: "inline", marginRight: 4, color: COLORS.verde }} />
                Finalizada el {item.fechaCompletada}{item.horaCompletada ? ` · ${item.horaCompletada}` : ""}
              </span>
              {!esPrev && item.fecha && (
                <span className="text-[11px] font-semibold" style={{ color: COLORS.verde }}>
                  Respuesta: {duracionTexto(horasEntre(item.fecha, item.hora, item.fechaCompletada, item.horaCompletada) / 24)}
                </span>
              )}
            </div>
          )}

          {corrige ? (
            <>
              {esServ && novedadServicio(item) && (
                <Field label="Detalle de novedad" hint="Heredado de la solicitud.">
                  <ReadOnly>{novedadServicio(item)}</ReadOnly>
                </Field>
              )}
              <Field label={esServ ? "Trabajo a realizar" : esPrev ? "Tarea" : "Descripción de la solicitud"}>
                {esPrev || esServ ? (
                  <input value={txt} onChange={(e) => setTxt(e.target.value)} className={inputCls} style={inputStyle} />
                ) : (
                  <textarea value={txt} onChange={(e) => setTxt(e.target.value)} rows={2}
                    className={`${inputCls} resize-none`} style={inputStyle} />
                )}
              </Field>

              {esServ && (
                <>
                  <Field label="Detalle del trabajo">
                    <textarea value={detalle} onChange={(e) => setDetalle(e.target.value)} rows={3}
                      className={`${inputCls} resize-none`} style={inputStyle} />
                  </Field>
                  <div className="grid grid-cols-2 gap-2">
                    <Field label="Proveedor">
                      <input value={proveedor} onChange={(e) => setProveedor(e.target.value)} className={inputCls} style={inputStyle} />
                    </Field>
                    <Field label="Valor aprobado">
                      <input type="number" min="0" step="0.01" value={presuAp}
                        onChange={(e) => setPresuAp(e.target.value)} placeholder="sin aprobar"
                        className={inputCls} style={inputStyle} />
                    </Field>
                  </div>
                </>
              )}

              {esCorr && (
                <div className="grid grid-cols-2 gap-2">
                  <Field label="Criticidad">
                    <select value={criticidad} onChange={(e) => setCriticidad(e.target.value)} className={inputCls} style={inputStyle}>
                      <option value="">Sin definir</option>
                      {CRITICIDAD_IDS.map((c) => <option key={c} value={c}>{CRITICIDAD[c].label}</option>)}
                    </select>
                  </Field>
                  <Field label="Reportado por">
                    <select value={solicitanteId} onChange={(e) => setSolicitanteId(e.target.value)} className={inputCls} style={inputStyle}>
                      <option value="">Sin definir</option>
                      {data.usuarios.map((u) => <option key={u.id} value={u.id}>{u.nombre}</option>)}
                    </select>
                  </Field>
                </div>
              )}
            </>
          ) : (
            esServ ? (
              <>
                {novedadServicio(item) && <Field label="Detalle de novedad"><ReadOnly>{novedadServicio(item)}</ReadOnly></Field>}
                {item.detalle && <Field label="Detalle del trabajo"><ReadOnly>{item.detalle}</ReadOnly></Field>}
              </>
            ) : !esPrev && (
              <p className="text-xs" style={cChar}>
                {item.descripcion}
                {item.origenCodigo && <span className="block text-[11px] mt-0.5" style={cSlate}>Continuación de {item.origenCodigo}</span>}
              </p>
            )
          )}

          {corrige && esCorr && (
            <Field label="Calificación del solicitante">
              <div className="flex items-center gap-2">
                <Estrellas valor={Number(calif) || 0} onChange={setCalif} size={16} />
                {Number(calif) > 0 && (
                  <button onClick={() => setCalif(0)} className="text-[10px] font-semibold" style={cSlate}>quitar</button>
                )}
              </div>
            </Field>
          )}

          {!corrige && !esPrev && item.calificacion > 0 && (
            <div className="rounded-md p-2.5" style={{ background: `${COLORS.ambar}12` }}>
              <p className="text-[10px] font-semibold uppercase tracking-wide mb-1" style={cSlate}>Calificación del solicitante</p>
              <div className="flex items-center gap-2 flex-wrap">
                <Estrellas valor={item.calificacion} size={15} readOnly />
                <span className="text-[11px] font-semibold" style={{ color: COLORS.ambar }}>{CALIF_TEXTO[item.calificacion]}</span>
              </div>
              {item.comentarioCalif && <p className="text-xs mt-1.5" style={cChar}>“{item.comentarioCalif}”</p>}
            </div>
          )}
          {/* El procedimiento se llena una vez iniciada la orden */}
          {esPrev && (item.checklist || []).length > 0 && (corrige || !["programada", "pendiente"].includes(item.estado)) && (
            <ChecklistEjecucion
              items={item.checklist}
              readOnly={item.estado === "completada"}
              compacto
              onChange={(items) => acciones.updateActividad(item, { checklist: items })} />
          )}

          {corrige && <Field label="Estado" hint={!fProg ? "Sin fecha programada solo puede estar en Sin Programar. Asigna una fecha arriba para poder avanzarla." : undefined}>
            <select value={estadoForm} onChange={(e) => setEstado(e.target.value)} className="w-full border rounded-md px-2 py-2 text-sm" style={inputStyle}>
              {/* "Sin Programar" aparece en la lista: antes no estaba, así que
                  una actividad pendiente mostraba "Programada" por defecto y se
                  guardaba con ese estado aunque no tuviera fecha. Los estados
                  que exigen fecha se deshabilitan mientras no la haya. */}
              <option value="pendiente">{ESTADOS.pendiente.label}</option>
              {ESTADOS_EJECUCION.map((e) => (
                <option key={e} value={e} disabled={!fProg}>{ESTADOS[e].label}</option>
              ))}
            </select>
          </Field>}

          {/* La orden se lee de arriba abajo: materiales, servicios, fotos y, al final, la bitácora (observaciones y estado) */}
          <Field label="Materiales">
            {esServ
              ? <PedidosOrden item={item} acciones={acciones} supervisor={esSupervisor} />
              : <MaterialesOrden item={item} data={data} acciones={acciones} supervisor={esSupervisor} />}
          </Field>
          {/* Consumo de bodega aplica a los tres tipos: cualquier actividad
              puede gastar material que ya existe en la bodega de su sede.
              Antes estaba limitado a preventivas, así que en correctivos y
              servicios solo aparecía la opción de material nuevo. */}
          {/* En modo corrección el supervisor también corrige el consumo de una
              orden finalizada: ajusta la bodega y el costo sin reabrir la orden,
              así no se vuelve a sellar el cierre ni cambian las fechas. */}
          <ConsumoStock item={item} stockSede={stockSede}
            onRegistrar={registrarConsumo} onQuitar={quitarConsumo}
            readOnly={item.estado === "completada" && !corrige} soloLista={!corrige} sinValores={!esSupervisor} />
          {(esPrev || esCorr) && (
            <Field label="Servicios externos">
              <ServiciosOrden item={item} data={data} acciones={acciones} supervisor={esSupervisor} />
            </Field>
          )}
          <FotosEvidencia fotos={fotosSolicitudDe(item)} readOnly={!corrige} label="Fotos del solicitante" carpeta="solicitudes"
            onChange={(fotos) => acciones.updateActividad(item, patchFotosSolicitud(fotos), { sinRegistro: true })} />
          <FotosEvidencia fotos={fotosDe(item)} onChange={(fotos) => acciones.updateActividad(item, patchFotos(item, fotos))}
            carpeta={esPrev ? "ordenes" : esServ ? "servicios" : "solicitudes"} />
          <AdjuntosPDF item={item} usuarios={data.usuarios} usuario={acciones.usuario} todos={esSupervisor}
            onChange={rol === "cliente" ? undefined : (adjuntos) => acciones.updateActividad(item, { adjuntos })} />
          <Field label="Bitácora de la orden" hint={corrige ? "Modo corrección: puedes corregir o borrar cada línea." : undefined}>
            <RegistroOrden texto={item.observaciones}
              onEditar={corrige ? (t) => acciones.updateActividad(item, { observaciones: t }, { sinRegistro: true }) : undefined} />
          </Field>
          <RegistrarAvance item={item} data={data} acciones={acciones} stock={stockSede} supervisor={esSupervisor}
            onFinalizada={() => { if (onCompletada) onCompletada(); else setOpen(false); }} />
          {esCorr && rol !== "cliente" && <BloqueInfra item={item} acciones={acciones} supervisor={esSupervisor} />}
          {esServ && (
            <div className="rounded-md p-2.5 flex items-center justify-between gap-2" style={{ background: COLORS.cream }}>
              <span className="text-xs min-w-0" style={cChar}>{item.proveedor || "Sin proveedor"}</span>
              {rol !== "tecnico" && (
                <span className="text-sm font-bold shrink-0" style={cOrange}>{money(costoServicio(item))}</span>
              )}
            </div>
          )}

          <div className="flex items-center justify-end gap-2">
            {corrige && !confirmarBorrado && (
              <button onClick={() => setConfirmarBorrado(true)}
                className="text-[10px] font-semibold" style={{ color: COLORS.rojo }}>
                Eliminar actividad
              </button>
            )}
          </div>

          {corrige && confirmarBorrado && (
            <div className="rounded-md p-2.5" style={{ background: `${COLORS.rojo}0D` }}>
              <p className="text-[10px] text-center mb-1.5" style={{ color: COLORS.rojo }}>
                Se borra por completo y no se puede deshacer.
              </p>
              <div className="flex gap-1.5">
                <button onClick={() => setConfirmarBorrado(false)}
                  className="flex-1 py-1.5 rounded-md text-[11px] font-semibold border"
                  style={{ borderColor: COLORS.line, color: COLORS.charcoal }}>
                  Cancelar
                </button>
                <button onClick={() => acciones.eliminarActividad(item)}
                  className="flex-1 py-1.5 rounded-md text-[11px] font-semibold text-white"
                  style={{ background: COLORS.rojo }}>
                  Sí, eliminar
                </button>
              </div>
            </div>
          )}

          {puedeReprogramar && (
            <button onClick={() => setReprogramar(true)}
              className="w-full flex items-center justify-center gap-1.5 text-xs font-semibold py-2 rounded-md border"
              style={{ borderColor: COLORS.ambar, color: COLORS.ambar, background: "white" }}>
              <CalendarDays size={13} /> Reprogramar
            </button>
          )}

          {reprogramar && (
            <Modal title="Reprogramar actividad" onClose={() => setReprogramar(false)} wide>
              <FormReprogramar item={item} data={data} usuario={acciones.usuario}
                onClose={() => setReprogramar(false)}
                onConfirm={({ fechaProgramada, estado: nuevoEstado, registro, momento }) => {
                  acciones.updateActividad(item, {
                    fechaProgramada, estado: nuevoEstado,
                    reprogramaciones: [...(item.reprogramaciones || []), registro],
                  }, { comentario: {
                    texto: `Reprogramada: ${registro.motivo}${registro.detalle ? ` · ${registro.detalle}` : ""}`,
                    etiqueta: nuevoEstado === "espera" ? "espera" : "",
                    momento,
                  } });
                  setEstado(nuevoEstado);
                }} />
            </Modal>
          )}

          {/* El técnico solo guarda aquí lo que no pasa por "Registrar avance"
              (agendar, reasignar); si no hay nada pendiente, no se muestra */}
          {(corrige || sinGuardar || guardado) && <div>
            <button onClick={guardar} disabled={guardado === "ok"}
              className="w-full py-2 rounded-md text-sm font-semibold text-white flex items-center justify-center gap-1.5 transition-colors"
              style={{ background: guardado === "ok" ? COLORS.verde : sinGuardar ? COLORS.orange : COLORS.charcoal }}>
              {guardado === "ok"
                ? <><CheckCircle2 size={14} /> Cambios guardados</>
                : sinGuardar ? "Guardar cambios" : "Sin cambios por guardar"}
            </button>
            {sinGuardar && guardado !== "ok" && (
              <p className="text-[10px] mt-1 text-center" style={{ color: COLORS.orange }}>Tienes cambios sin guardar.</p>
            )}
          </div>}
        </div>
      )}

      {confirmarCierre && (
        <Modal title="¿Marcar como completada?" onClose={() => setConfirmarCierre(false)}>
          <div className="space-y-3">
            <p className="text-sm" style={cChar}>
              <strong>{item.codigo}</strong> · {item.tarea}
            </p>
            <p className="text-xs" style={cSlate}>
              Se registrará la fecha y hora de cierre.
              La actividad quedará cerrada y se podrá consultar en Reportes.
            </p>
            <div className="flex gap-2">
              <button onClick={() => setConfirmarCierre(false)}
                className="flex-1 text-xs font-semibold py-2.5 rounded-md border" style={{ borderColor: COLORS.line, color: COLORS.charcoal }}>
                Cancelar
              </button>
              <button onClick={guardar}
                className="flex-1 text-xs font-semibold py-2.5 rounded-md text-white" style={{ background: COLORS.verde }}>
                Sí, completar
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

/* Hallazgo de inspección: el técnico levanta un correctivo en sus sedes. */
function VistaTecnico({ data, persist, persistYa, user, onLogout, ultimaSync }) {
  const acciones = useAcciones(data, persist, user);
  const [tab, setTab] = useState(SOL_DE_AVISO ? "mias" : "dashboard");
  const [mes, setMes] = useState(mesKey(fmtDate(new Date())));
  // Al tocar una notificación de solicitud nueva, se salta a Programación
  const destinoNotif = React.useContext(NotifCtx)?.destino;
  const [destinoAplicado, setDestinoAplicado] = useState(null);
  const [hallazgo, setHallazgo] = useState(false);
  const [activar, setActivar] = useState(null);
  const [ejecutar, setEjecutar] = useState(null);   // actividad abierta desde el calendario
  if (destinoNotif && destinoNotif.ts !== destinoAplicado) {
    setDestinoAplicado(destinoNotif.ts);
    setTab(destinoNotif.tab);
    const foco = focoProgramacion(data, destinoNotif.id);
    if (foco?.activar) setActivar(foco.activar);
    if (foco?.ejecutar) setEjecutar(foco.ejecutar);
    if (destinoNotif.orden) setEjecutar(destinoNotif.orden);
  }
  const [msg, setMsg] = useState("");

  const misSedes = sedesVisibles(data, user);
  const misSedeIds = misSedes.map((s) => s.id);
  const pendientes = getPendientes(data).filter((p) => misSedeIds.includes(p.sedeId));

  /* La tarjeta abierta se relee del estado vigente para reflejar lo ya
     guardado (checklist, foto, materiales) sin cerrar el modal. */
  const enEdicion = ejecutar
    ? (ejecutar.tipo === "preventivo" ? data.ordenes.find((o) => o.id === ejecutar.id)
      : ejecutar.tipo === "servicio" ? (data.servicios || []).find((x) => x.id === ejecutar.id)
      : data.solicitudes.find((x) => x.id === ejecutar.id))
    : null;
  const activables = pendientes.filter((p) => p.tipo !== "servicio").length;
  const actividades = actividadesDeTecnico(data, user.id);
  const activas = actividades.filter((a) => a.estado !== "completada");
  const cerradas = actividades.filter((a) => a.estado === "completada");

  const tabs = [
    { id: "dashboard", label: "Dashboard", icon: <BarChart3 size={14} /> },
    { id: "sedes", label: "Sedes", icon: <Building2 size={14} /> },
    { id: "programacion", label: `Programación (${activables})`, icon: <CalendarDays size={14} /> },
    { id: "mias", label: `Actividades (${activas.length})`, icon: <Wrench size={14} /> },
    { id: "planual", label: "Plan anual", icon: <CalendarDays size={14} /> },
    { id: "monitoreo", label: "Monitoreo", icon: <BarChart3 size={14} /> },
    { id: "bodega", label: "Bodega", icon: <Layers size={14} /> },
  ];

  // El técnico adelanta una actividad pendiente y queda asignada a él
  const activarActividad = (item, tecnicoId, fecha, duracionValor, duracionUnidad) => {
    // Red de seguridad: sin fecha se asigna el técnico pero sigue pendiente
    const estadoNuevo = fecha ? "programada" : "pendiente";
    if (item.tipo === "correctivo") {
      persist((data) => ({
        ...data,
        solicitudes: data.solicitudes.map((x) =>
          x.id === item.solicitudId ? { ...x, tecnicoId, fechaProgramada: fecha, duracionValor, duracionUnidad, estado: estadoNuevo,
            observaciones: conRegistro(x.observaciones, [lineaRegistro(user?.nombre, `Activada · Responsable: ${usuarioNombre(data.usuarios, tecnicoId)}${fecha ? ` · Programada para ${fmtDMY(fecha)}` : " · sin fecha"}`, undefined, momentoDeProgramacion(fecha))]) } : x),
      }));
    } else {
      persist((data) => { const n = siguienteNumero(data, "OT"); return {
        ...data,
        ordenes: [...data.ordenes, {
          id: uid("ot"), codigo: codigoDe("OT", n),
          planId: item.planId, tarea: item.tarea, checklist: checklistDesdePasos(item.procedimientoPasos),
          categoria: item.categoria, frecuencia: item.frecuencia,
          duracionValor, duracionUnidad,
          sedeId: item.sedeId, faseId: item.faseId, activoId: item.activoId,
          tecnicoId, fechaProgramada: fecha, fechaCompletada: "",
          estado: "programada", foto: "",
          observaciones: lineaRegistro(user?.nombre, `Orden creada desde el plan · Responsable: ${usuarioNombre(data.usuarios, tecnicoId)} · Programada para ${fmtDMY(fecha)}`, undefined, momentoDeProgramacion(fecha)),
          materiales: [], materialesEstado: "", consumos: [], createdAt: fmtDate(new Date()),
        }],
        otCounter: n + 1,
      }; });
    }
    setMsg("Actividad activada y asignada a ti. Ya aparece en el calendario.");
    setTimeout(() => setMsg(""), 4000);
  };

  const crearHallazgo = async (form) => {
    const nueva = {
      id: uid("sol"), codigo: "",
      sedeId: form.sedeId, faseId: form.faseId, activoId: form.activoId,
      descripcion: form.descripcion, criticidad: form.criticidad || "",
      solicitanteId: form.solicitanteId || user.id, ...altaNovedad(form, user, data.usuarios),
      // El técnico de la sede queda asignado desde el reporte; sin fecha aún
      estado: "pendiente",
      tecnicoId: form.area ? "" : (tecnicosDeSede(data.usuarios, form.sedeId)[0]?.id || ""),
      fechaProgramada: "", fechaCompletada: "",
      foto: "", ...patchFotosSolicitud(form.fotos || []), resolucion: "",
      materiales: [], materialesEstado: "", consumos: [], reprogramaciones: [],
      calificacion: 0, comentarioCalif: "",
    };
    setMsg("Enviando…");
    let codigo = "";
    const ok = await persistYa((data) => {
      const n = siguienteNumero(data, "SOL");
      codigo = codigoDe("SOL", n);
      return { ...data, solicitudes: [{ ...nueva, codigo }, ...data.solicitudes], solCounter: n + 1 };
    });
    setMsg(ok
      ? `Novedad ${codigo} reportada. Queda pendiente de programación.`
      : "No se pudo enviar: revisa tu conexión y vuelve a intentarlo.");
    setTimeout(() => setMsg(""), ok ? 4000 : 8000);
  };

  return (
   <ProveedorDetalle data={data}>
    <div className="w-full max-w-screen-2xl mx-auto px-4 lg:px-8 pb-16">
      <AppHeader user={user} onLogout={onLogout} ultimaSync={ultimaSync} sedesTexto={`${misSedes.length} sede${misSedes.length === 1 ? "" : "s"}`} />
      <Tabs tabs={tabs} active={tab} onChange={setTab} />

      {msg && (
        <div className="mt-3 text-sm rounded-md p-3 flex items-center gap-2" style={{ background: `${COLORS.verde}15`, color: COLORS.verde }}>
          <CheckCircle2 size={16} /> {msg}
        </div>
      )}

      {tab === "dashboard" && <Dashboard data={data} persist={persist} sedes={misSedes} mes={mes} onMesChange={setMes} mostrarPresupuesto mostrarSatisfaccion />}

      {tab === "mias" && (
        <div className="mt-4">
          <VistaActividades data={data} persist={persist} persistYa={persistYa} user={user} rol="tecnico" misSedeIds={misSedeIds}
            onReportar={() => setHallazgo(true)} />
        </div>
      )}

      {tab === "bodega" && <VistaBodega data={data} persist={persist} sedes={misSedes} editable={false} user={user} />}
      {tab === "sedes" && (
        <AdminSedes data={{ ...data, sedes: misSedes }} persist={persist} editable={false} />
      )}
      {tab === "planual" && <VistaPlanAnual data={data} sedes={misSedes} />}
      {tab === "monitoreo" && <VistaMonitoreo data={{ ...data, sedes: misSedes }} />}

      {tab === "programacion" && (
        <PanelProgramacion data={data} sedes={misSedes} pendientes={pendientes} onActivar={setActivar}
          tecnicoDefault={user.id} onEditar={setEjecutar} acciones={acciones} ocultarCosto
          extraCabecera={(
            <button onClick={() => setHallazgo(true)}
              className="ml-1 flex items-center gap-1 text-[11px] font-semibold px-2.5 py-1 rounded-md border bg-white"
              style={{ borderColor: COLORS.orange, color: COLORS.orange }}>
              <Plus size={12} /> Reportar novedad
            </button>
          )}
          nota="Sin programar en tus sedes. Al activar una queda asignada a ti y aparece en el calendario." />
      )}

      {activar && (
        <Modal title="Adelantar actividad" onClose={() => setActivar(null)}>
          <FormActivar item={activar} data={data} soloTecnico={user}
            onConfirm={({ tecnicoId, fecha, duracionValor, duracionUnidad }) => { activarActividad(activar, tecnicoId, fecha, duracionValor, duracionUnidad); setActivar(null); }}
            onClose={() => setActivar(null)} />
        </Modal>
      )}

      {enEdicion && (
        <Modal title={`Ejecutar ${enEdicion.codigo}`} onClose={() => setEjecutar(null)} wide>
          <TarjetaActividad
            item={{
              ...enEdicion,
              tipo: ejecutar.tipo,
              tarea: ejecutar.tipo === "correctivo" ? enEdicion.descripcion
                : ejecutar.tipo === "servicio" ? enEdicion.trabajo : enEdicion.tarea,
              fechaProgramada: ejecutar.tipo === "servicio" ? enEdicion.fecha : enEdicion.fechaProgramada,
            }}
            data={data} acciones={acciones} rol="tecnico" abiertoInicial onCompletada={() => setEjecutar(null)} />
        </Modal>
      )}

      {hallazgo && (
        <ModalReportarNovedad data={data} sedes={misSedes} user={user}
          onSubmit={crearHallazgo} onClose={() => setHallazgo(false)} />
      )}
    </div>
   </ProveedorDetalle>
  );
}

/* ============================================================================
   11. ADMIN · Edición de la jerarquía de sedes
   ========================================================================= */

function EditableLabel({ value, onSave, className, style }) {
  const [editing, setEditing] = useState(false);
  const [val, setVal] = useState(value);
  useEffect(() => setVal(value), [value]);

  if (editing) {
    return (
      <input autoFocus value={val} onChange={(e) => setVal(e.target.value)} onClick={(e) => e.stopPropagation()}
        onBlur={() => { const v = val.trim(); if (v) onSave(v); else setVal(value); setEditing(false); }}
        onKeyDown={(e) => { if (e.key === "Enter") e.currentTarget.blur(); if (e.key === "Escape") { setVal(value); setEditing(false); } }}
        className="border rounded px-1.5 py-0.5 text-sm outline-none w-full" style={{ borderColor: COLORS.orange, ...style }} />
    );
  }
  return (
    <span className={`inline-flex items-center gap-1 cursor-text ${className}`} style={style}
      onClick={(e) => { e.stopPropagation(); setEditing(true); }} title="Toca para renombrar">
      {value}<Pencil size={10} style={{ opacity: 0.4, flexShrink: 0 }} />
    </span>
  );
}

function InlineAdd({ placeholder, onAdd, small }) {
  const [editing, setEditing] = useState(false);
  const [value, setValue] = useState("");
  const submit = () => { if (value.trim()) onAdd(value.trim()); setValue(""); setEditing(false); };

  if (!editing) {
    return (
      <button onClick={(e) => { e.stopPropagation(); setEditing(true); }}
        className={`flex items-center gap-1.5 font-semibold ${small ? "text-[11px] py-1" : "text-xs py-2"}`} style={cOrange}>
        <Plus size={small ? 12 : 14} /> {placeholder}
      </button>
    );
  }
  return (
    <div className="flex items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
      <input autoFocus value={value} onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => { if (e.key === "Enter") submit(); if (e.key === "Escape") { setValue(""); setEditing(false); } }}
        placeholder={placeholder} className="flex-1 border rounded px-2 py-1 text-xs outline-none" style={{ borderColor: COLORS.orange }} />
      <button onClick={submit} className="text-xs font-semibold px-2 py-1 rounded text-white shrink-0" style={{ background: COLORS.orange }}>OK</button>
      <button onClick={() => { setEditing(false); setValue(""); }} className="shrink-0"><X size={14} color={COLORS.slate} /></button>
    </div>
  );
}

function DeleteBtn({ onConfirm, size = 13 }) {
  const [ask, setAsk] = useState(false);
  if (!ask) return <button onClick={(e) => { e.stopPropagation(); setAsk(true); }} className="shrink-0 opacity-50 hover:opacity-100"><Trash2 size={size} color={COLORS.slate} /></button>;
  return (
    <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
      <button onClick={onConfirm} className="text-[9px] font-semibold px-1.5 py-1 rounded text-white" style={{ background: COLORS.rojo }}>Sí</button>
      <button onClick={() => setAsk(false)} className="text-[9px] font-semibold" style={cSlate}>No</button>
    </div>
  );
}

/* Ficha de la sede: datos maestros que alimentan presupuesto y costo/estudiante. */
function FormSede({ initial, onSave, onClose }) {
  const [nombre, setNombre] = useState(initial?.nombre || "");
  const [estudiantes, setEstudiantes] = useState(initial?.estudiantes ?? "");
  const [presupuesto, setPresupuesto] = useState(initial?.presupuestoPreventivo ?? PRESUPUESTO_MENSUAL_SEDE);
  const [fee, setFee] = useState(initial?.feeServicio ?? "");
  const [constructor, setConstructor] = useState(initial?.constructor || "");
  const [foto, setFoto] = useState(initial?.foto || "");
  const est = Number(estudiantes) || 0;

  return (
    <div className="space-y-3">
      <FotoUploader foto={foto} onChange={setFoto} carpeta="Asset/sedes" label="Foto de la sede" />

      <Field label="Nombre de la sede">
        <input value={nombre} onChange={(e) => setNombre(e.target.value)} placeholder="Ej. Quitumbe" className={inputCls} style={inputStyle} />
      </Field>

      <div className="grid grid-cols-2 gap-2">
        <Field label="N° de estudiantes">
          <input type="number" min="0" value={estudiantes} onChange={(e) => setEstudiantes(e.target.value)} placeholder="0" className={inputCls} style={inputStyle} />
        </Field>
        <Field label="Presupuesto materiales (USD/mes)">
          <input type="number" min="0" step="0.01" value={presupuesto} onChange={(e) => setPresupuesto(e.target.value)} placeholder="100" className={inputCls} style={inputStyle} />
        </Field>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <Field label="Fee de servicio (USD/mes)">
          <input type="number" min="0" step="0.01" value={fee} onChange={(e) => setFee(e.target.value)} placeholder="450" className={inputCls} style={inputStyle} />
        </Field>
        <Field label="Constructor">
          <input value={constructor} onChange={(e) => setConstructor(e.target.value)} placeholder="Constructora" className={inputCls} style={inputStyle} />
        </Field>
      </div>

      {est > 0 && (
        <p className="text-[10px] rounded-md p-2" style={{ background: COLORS.cream, color: COLORS.slate }}>
          Base fija: fee {money(fee)} ÷ {est} estudiantes = <strong>{money((Number(fee) || 0) / est)}</strong> por estudiante al mes.
        </p>
      )}

      <button disabled={!nombre.trim()}
        onClick={() => {
          onSave({
            nombre: nombre.trim(),
            estudiantes: Number(estudiantes) || 0,
            presupuestoPreventivo: Number(presupuesto) || 0,
            feeServicio: Number(fee) || 0,
            constructor: constructor.trim(),
            foto,
          });
          onClose();
        }}
        className="w-full py-2.5 rounded-md font-semibold text-sm text-white disabled:opacity-40" style={{ background: COLORS.orange }}>
        {initial ? "Guardar cambios" : "Crear sede"}
      </button>
    </div>
  );
}

/* Miniatura de foto para usar inline en filas compactas (fila de fase o de
   activo), donde el Field completo de FotoUploader no cabe. Mismo mecanismo
   de subida (comprimir + Storage), solo que el control es un cuadrito con
   la imagen o un ícono de cámara. */
function FotoMini({ foto, onChange, carpeta, size = 36, editable = true }) {
  const inputRef = useRef(null);
  const [cargando, setCargando] = useState(false);
  const [ampliada, setAmpliada] = useState(false);

  const subir = async (file) => {
    if (!file) return;
    setCargando(true);
    try {
      const blob = await comprimirImagen(file);
      const ruta = `${carpeta}/${uid("foto")}.jpg`;
      onChange(await uploadFile(ruta, blob));
    } catch (err) {
      console.error("[foto mini]", err);
    } finally {
      setCargando(false);
    }
  };

  if (!editable && !foto) return null;

  return (
    <div className="relative shrink-0" style={{ width: size, height: size }}>
      <button
        onClick={(e) => {
          e.stopPropagation();
          if (foto) setAmpliada(true);
          else if (editable) inputRef.current?.click();
        }}
        disabled={cargando}
        title={foto ? "Ver foto" : editable ? "Agregar foto" : undefined}
        className="rounded-md border overflow-hidden flex items-center justify-center disabled:opacity-50"
        style={{ width: size, height: size, borderColor: COLORS.line, background: foto ? "transparent" : COLORS.paper }}>
        {foto ? <img src={foto} alt="" className="w-full h-full object-cover" /> : editable ? <Camera size={13} color={COLORS.slate} /> : null}
      </button>

      {editable && foto && !cargando && (
        <>
          <button onClick={(e) => { e.stopPropagation(); inputRef.current?.click(); }}
            title="Cambiar foto"
            className="absolute -bottom-1.5 -right-1.5 w-4 h-4 rounded-full bg-white border flex items-center justify-center" style={bLine}>
            <Pencil size={8} color={COLORS.orange} />
          </button>
          <button onClick={(e) => { e.stopPropagation(); onChange(""); }}
            title="Quitar foto"
            className="absolute -top-1.5 -right-1.5 w-4 h-4 rounded-full bg-white border flex items-center justify-center" style={bLine}>
            <X size={9} color={COLORS.rojo} />
          </button>
        </>
      )}

      {editable && (
        <input ref={inputRef} type="file" accept="image/*" className="hidden"
          onClick={(e) => e.stopPropagation()}
          onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; subir(f); }} />
      )}

      {ampliada && foto && <ImagenAmpliada src={foto} onClose={() => setAmpliada(false)} />}
    </div>
  );
}

/* Intercambia un elemento con su vecino (arriba o abajo) para reordenar
   visualmente sedes/fases/activos. dir: -1 sube, +1 baja. */
function moverEnArray(arr, index, dir) {
  const destino = index + dir;
  if (destino < 0 || destino >= arr.length) return arr;
  const copia = [...arr];
  [copia[index], copia[destino]] = [copia[destino], copia[index]];
  return copia;
}

function BotonesMover({ index, total, onMover }) {
  return (
    <div className="flex flex-col gap-0.5 shrink-0">
      <button onClick={(e) => { e.stopPropagation(); onMover(-1); }} disabled={index === 0}
        title="Subir" className="w-5 h-4 flex items-center justify-center rounded disabled:opacity-25" style={{ background: COLORS.paper }}>
        <ChevronUp size={11} color={COLORS.slate} />
      </button>
      <button onClick={(e) => { e.stopPropagation(); onMover(1); }} disabled={index === total - 1}
        title="Bajar" className="w-5 h-4 flex items-center justify-center rounded disabled:opacity-25" style={{ background: COLORS.paper }}>
        <ChevronDown size={11} color={COLORS.slate} />
      </button>
    </div>
  );
}

function AdminSedes({ data, persist, editable = true }) {
  const [abiertas, setAbiertas] = useState({});
  const [qr, setQr] = useState(null);
  const [fichaSede, setFichaSede] = useState(null);
  const toggle = (id) => setAbiertas((p) => ({ ...p, [id]: !p[id] }));

  const setSedes = (sedes) => persist((data) => ({ ...data, sedes }));
  const mapSede = (sedeId, fn) => setSedes(data.sedes.map((s) => (s.id === sedeId ? fn(s) : s)));
  const mapFase = (sedeId, faseId, fn) => mapSede(sedeId, (s) => ({ ...s, fases: s.fases.map((f) => (f.id === faseId ? fn(f) : f)) }));

  const resumen = (sedeId, faseId, activoId) => {
    const match = (x) => x.sedeId === sedeId && (!faseId || x.faseId === faseId) && (!activoId || x.activoId === activoId);
    const prev = data.planes.filter((p) => (p.aplicaciones || []).some(match)).length;
    const cor = data.solicitudes.filter(match);
    return { prev, cor: cor.length, abiertas: cor.filter((c) => c.estado === "pendiente").length };
  };

  const Resumen = ({ r }) => (
    <div className="flex items-center gap-1.5 mt-1 flex-wrap">
      <Chip><Wrench size={9} /> {r.prev} prev.</Chip>
      <Chip color={r.abiertas > 0 ? COLORS.rojo : COLORS.slate}>
        <AlertTriangle size={9} /> {r.cor} correc.{r.abiertas > 0 ? ` · ${r.abiertas} sin programar` : ""}
      </Chip>
    </div>
  );

  const qrUrl = qr ? `https://api.qrserver.com/v1/create-qr-code/?size=220x220&data=${encodeURIComponent(`https://industria-me.net/?activo=${qr.activoId}`)}` : null;

  return (
    <div className="mt-4 space-y-2">
      <p className="text-xs mb-1" style={cSlate}>
        {editable
          ? "Cada sede guarda su ficha (estudiantes, presupuesto de materiales, fee de servicio y constructor) y su árbol de fases y activos."
          : "Sedes, fases y activos de tu alcance, con sus actividades registradas."}
      </p>
      {data.sedes.map((sede, iSede) => {
        const abierta = !!abiertas[sede.id];
        return (
          <div key={sede.id} className="border rounded-md overflow-hidden" style={cardStyle}>
            <div className="flex items-center gap-2.5 p-3" style={{ background: abierta ? COLORS.cream : "white" }}>
              {editable && (
                <BotonesMover index={iSede} total={data.sedes.length}
                  onMover={(dir) => setSedes(moverEnArray(data.sedes, iSede, dir))} />
              )}
              <button onClick={() => toggle(sede.id)} className="shrink-0">
                {abierta ? <ChevronDown size={16} color={COLORS.charcoal} /> : <ChevronRight size={16} color={COLORS.charcoal} />}
              </button>
              <span className="w-2.5 h-2.5 rounded-full shrink-0" style={{ background: sedeColor(data.sedes, sede.id) }} />
              <FotoMini foto={sede.foto} editable={false} size={36} />
              <div className="min-w-0 flex-1 cursor-pointer" onClick={() => toggle(sede.id)}>
                <p className="text-sm font-bold" style={cChar}>{sede.nombre}</p>
                {editable && (
                  <div className="flex items-center gap-1.5 flex-wrap mt-0.5">
                    <Chip><Users size={9} /> {sede.estudiantes || 0} est.</Chip>
                    <Chip color={COLORS.orange}>{money(sede.presupuestoPreventivo)}/mes mat.</Chip>
                    <Chip color={COLORS.verde}>fee {money(sede.feeServicio)}</Chip>
                  </div>
                )}
                <Resumen r={resumen(sede.id)} />
              </div>
              {editable && (
                <>
                  <button onClick={(e) => { e.stopPropagation(); setFichaSede({ sede }); }} title="Editar ficha de la sede">
                    <Pencil size={14} color={COLORS.slate} />
                  </button>
                  <DeleteBtn size={14} onConfirm={() => setSedes(data.sedes.filter((s) => s.id !== sede.id))} />
                </>
              )}
            </div>

            {abierta && (
              <div className="pl-4 pr-3 pb-3" style={{ borderTop: `1px solid ${COLORS.line}` }}>
                {sede.fases.map((fase, iFase) => (
                  <FaseAdmin key={fase.id} sede={sede} fase={fase} resumen={resumen} Resumen={Resumen}
                    mapFase={mapFase} mapSede={mapSede} setQr={setQr} editable={editable}
                    index={iFase} total={sede.fases.length}
                    onMover={(dir) => mapSede(sede.id, (s) => ({ ...s, fases: moverEnArray(s.fases, iFase, dir) }))} />
                ))}
                {sede.fases.length === 0 && <Empty>Esta sede aún no tiene fases.</Empty>}
                {editable && (
                  <div className="mt-2">
                    <InlineAdd placeholder="Agregar fase"
                      onAdd={(nombre) => mapSede(sede.id, (s) => ({ ...s, fases: [...s.fases, { id: uid("fase"), nombre, activos: [] }] }))} />
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })}

      {editable && (
        <button onClick={() => setFichaSede({})} className="flex items-center gap-1.5 text-xs font-semibold px-3 py-2 rounded-md text-white mt-1" style={{ background: COLORS.orange }}>
          <Plus size={13} /> Nueva sede
        </button>
      )}

      {fichaSede && (
        <Modal title={fichaSede.sede ? "Ficha de la sede" : "Nueva sede"} onClose={() => setFichaSede(null)} wide>
          <FormSede initial={fichaSede.sede} onClose={() => setFichaSede(null)}
            onSave={(f) => fichaSede.sede
              ? mapSede(fichaSede.sede.id, (s) => ({ ...s, ...f }))
              : setSedes([...data.sedes, { id: uid("sede"), ...f, fases: [] }])} />
        </Modal>
      )}

      {qr && (
        <Modal title="Código QR del activo" onClose={() => setQr(null)}>
          <div className="text-center space-y-3">
            <p className="text-sm font-semibold" style={cChar}>{qr.activoNombre}</p>
            <p className="text-xs" style={cSlate}>{qr.sedeNombre} · {qr.faseNombre}</p>
            <img src={qrUrl} alt="QR" className="mx-auto rounded border" style={bLine} />
            <p className="text-xs" style={cSlate}>
              Imprime y pega este QR en el activo. Al escanearlo, el solicitante abre el formulario ya ubicado.
            </p>
            <a href={qrUrl} download={`qr-${qr.activoNombre}.png`} className="inline-flex items-center gap-2 text-xs font-semibold px-3 py-2 rounded-md text-white" style={{ background: COLORS.charcoal }}>
              <Download size={13} /> Descargar QR
            </a>
          </div>
        </Modal>
      )}
    </div>
  );
}

function FaseAdmin({ sede, fase, resumen, Resumen, mapFase, mapSede, setQr, editable = true, index, total, onMover }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="border-l-2 pl-3 mt-2" style={bLine}>
      <div className="flex items-center justify-between py-2 gap-2">
        <div className="flex items-center gap-2 min-w-0 flex-1 cursor-pointer" onClick={() => setOpen(!open)}>
          {editable && onMover && <BotonesMover index={index} total={total} onMover={onMover} />}
          {open ? <ChevronDown size={14} color={COLORS.slate} /> : <ChevronRight size={14} color={COLORS.slate} />}
          <Layers size={13} color={COLORS.orange} />
          <FotoMini foto={fase.foto} carpeta="Asset/fases" size={30} editable={editable}
            onChange={(foto) => mapFase(sede.id, fase.id, (f) => ({ ...f, foto }))} />
          <div className="min-w-0">
            {editable ? (
              <EditableLabel value={fase.nombre} className="text-sm font-semibold block" style={cChar}
                onSave={(nombre) => mapFase(sede.id, fase.id, (f) => ({ ...f, nombre }))} />
            ) : (
              <p className="text-sm font-semibold" style={cChar}>{fase.nombre}</p>
            )}
            <Resumen r={resumen(sede.id, fase.id)} />
          </div>
        </div>
        {editable && (
          <DeleteBtn onConfirm={() => mapSede(sede.id, (s) => ({ ...s, fases: s.fases.filter((f) => f.id !== fase.id) }))} />
        )}
      </div>

      {open && (
        <div className="pb-2">
          <p className="text-[10px] font-semibold uppercase tracking-wide mb-1.5" style={cSlate}>Activos</p>
          <div className="space-y-2">
            {fase.activos.map((act, iAct) => (
              <div key={act.id} className="rounded-md p-2.5 border flex items-center justify-between gap-3" style={{ borderColor: COLORS.line, background: COLORS.paper }}>
                <div className="flex items-center gap-2 min-w-0 flex-1">
                  {editable && (
                    <BotonesMover index={iAct} total={fase.activos.length}
                      onMover={(dir) => mapFase(sede.id, fase.id, (f) => ({ ...f, activos: moverEnArray(f.activos, iAct, dir) }))} />
                  )}
                  <FotoMini foto={act.foto} carpeta="Asset/activos" size={30} editable={editable}
                    onChange={(foto) => mapFase(sede.id, fase.id, (f) => ({ ...f, activos: f.activos.map((a) => (a.id === act.id ? { ...a, foto } : a)) }))} />
                  <div className="min-w-0 flex-1">
                    {editable ? (
                      <EditableLabel value={act.nombre} className="text-xs font-semibold" style={cChar}
                        onSave={(nombre) => mapFase(sede.id, fase.id, (f) => ({ ...f, activos: f.activos.map((a) => (a.id === act.id ? { ...a, nombre } : a)) }))} />
                    ) : (
                      <p className="text-xs font-semibold" style={cChar}>{act.nombre}</p>
                    )}
                    <Resumen r={resumen(sede.id, fase.id, act.id)} />
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <button onClick={() => setQr({ activoId: act.id, activoNombre: act.nombre, sedeNombre: sede.nombre, faseNombre: fase.nombre })}
                    className="text-[11px] font-semibold px-2.5 py-1.5 rounded flex items-center gap-1" style={{ background: COLORS.charcoal, color: "white" }}>
                    <QrCode size={11} /> QR
                  </button>
                  {editable && (
                    <DeleteBtn onConfirm={() => mapFase(sede.id, fase.id, (f) => ({ ...f, activos: f.activos.filter((a) => a.id !== act.id) }))} />
                  )}
                </div>
              </div>
            ))}
            {fase.activos.length === 0 && <Empty>Sin activos todavía.</Empty>}
          </div>
          {editable && (
            <div className="mt-2">
              <InlineAdd placeholder="Agregar activo" small
                onAdd={(nombre) => mapFase(sede.id, fase.id, (f) => ({ ...f, activos: [...f.activos, { id: uid("act"), nombre }] }))} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/* ============================================================================
   12. ADMIN · Planes de mantenimiento
   ========================================================================= */

const TODO = "__TODO__";

function FilaAplicacion({ row, index, sedes, onChange, onRemove, canRemove }) {
  const sede = sedes.find((s) => s.id === row.sedeId);
  const faseEsp = row.faseId !== TODO;
  const fase = faseEsp ? sede?.fases.find((f) => f.id === row.faseId) : null;

  return (
    <div className="border rounded-md p-2.5" style={bLine}>
      <div className="flex items-center justify-between mb-2">
        <span className="text-[10px] font-semibold uppercase tracking-wide" style={cSlate}>Ubicación {index + 1}</span>
        {canRemove && <button onClick={() => onRemove(row.id)}><X size={14} color={COLORS.slate} /></button>}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <Field label="Sede">
          <select value={row.sedeId} onChange={(e) => onChange(row.id, { sedeId: e.target.value, faseId: TODO, activoId: TODO })}
            className="w-full border rounded-md px-2 py-1.5 text-xs" style={inputStyle}>
            {sedes.map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}
          </select>
        </Field>
        <Field label="Fase">
          <select value={row.faseId} onChange={(e) => onChange(row.id, { faseId: e.target.value, activoId: TODO })}
            className="w-full border rounded-md px-2 py-1.5 text-xs" style={inputStyle}>
            <option value={TODO}>Toda la sede</option>
            {(sede?.fases || []).map((f) => <option key={f.id} value={f.id}>{f.nombre}</option>)}
          </select>
        </Field>
      </div>
      <div className="grid grid-cols-2 gap-2 mt-2">
        {faseEsp ? (
          <Field label="Activo">
            <select value={row.activoId} onChange={(e) => onChange(row.id, { activoId: e.target.value })}
              className="w-full border rounded-md px-2 py-1.5 text-xs" style={inputStyle}>
              <option value={TODO}>Toda la fase</option>
              {(fase?.activos || []).map((a) => <option key={a.id} value={a.id}>{a.nombre}</option>)}
            </select>
          </Field>
        ) : <span />}
        <Field label="Último mantenimiento o inicio (opcional)"
          hint={row.fechaInicial
            ? (row.fechaInicial <= fmtDate(new Date()) ? "Cuenta como último mantenimiento realizado." : "Fecha futura: el plan arranca ese día.")
            : "Pasada: último mantenimiento realizado. Futura: día en que arranca."}>
          <input type="date" value={row.fechaInicial} onChange={(e) => onChange(row.id, { fechaInicial: e.target.value })}
            className="w-full border rounded-md px-2 py-1.5 text-xs" style={inputStyle} />
        </Field>
      </div>
    </div>
  );
}

function FormPlan({ data, initial, onSave, onClose, onAddCategoria }) {
  const categorias = data.categorias || CATEGORIAS_BASE;
  const [tarea, setTarea] = useState(initial?.tarea || "");
  const [pasos, setPasos] = useState(initial?.procedimientoPasos || []);
  const [categoria, setCategoria] = useState(initial?.categoria || categorias[0] || "");
  const [nuevaCat, setNuevaCat] = useState(null);
  const [frecuencia, setFrecuencia] = useState(initial?.frecuencia || FRECUENCIAS[0]);
  const [durVal, setDurVal] = useState(initial?.duracionValor ?? 30);
  const [durUni, setDurUni] = useState(initial?.duracionUnidad || "minutos");
  const [monitoreo, setMonitoreo] = useState(initial?.monitoreo || false);

  const emptyRow = () => ({ id: uid("row"), sedeId: data.sedes[0]?.id || "", faseId: TODO, activoId: TODO, fechaInicial: "" });
  const [rows, setRows] = useState(
    initial?.aplicaciones?.length
      ? initial.aplicaciones.map((a) => ({ id: uid("row"), sedeId: a.sedeId, faseId: a.faseId || TODO, activoId: a.activoId || TODO, fechaInicial: a.fechaInicial || "" }))
      : [emptyRow()]
  );

  const submit = () => {
    onSave({
      id: initial?.id || uid("plan"),
      /* Último recurso del arranque en el plan anual. Solo se fecha al crear:
         editar un plan viejo sin esta fecha le ponía la del día y corría su
         proyección. */
      createdAt: initial ? (initial.createdAt || "") : fmtDate(new Date()),
      tarea: tarea.trim(), procedimientoPasos: pasos.filter((p) => p.texto.trim()), categoria, frecuencia,
      duracionValor: Number(durVal) || 0, duracionUnidad: durUni, monitoreo,
      aplicaciones: rows.filter((r) => r.sedeId).map((r) => ({
        sedeId: r.sedeId,
        faseId: r.faseId === TODO ? "" : r.faseId,
        activoId: r.activoId === TODO ? "" : r.activoId,
        fechaInicial: r.fechaInicial || "",
      })),
    });
    onClose();
  };

  return (
    <div className="space-y-3">
      <Field label="Tarea">
        <input value={tarea} onChange={(e) => setTarea(e.target.value)} placeholder="Ej. Revisión de luminarias" className={inputCls} style={inputStyle} />
      </Field>

      <Field label="Procedimiento"
        hint="Cada paso define qué debe registrar el técnico en campo: una instrucción, una casilla, un valor con unidad, un Sí/No o un estado.">
        <EditorProcedimiento pasos={pasos} onChange={setPasos} />
      </Field>

      <Field label="Categoría">
        {nuevaCat === null ? (
          <select value={categoria} onChange={(e) => (e.target.value === "__NEW__" ? setNuevaCat("") : setCategoria(e.target.value))}
            className="w-full border rounded-md px-2 py-2 text-sm" style={inputStyle}>
            {categoria && !categorias.includes(categoria) && <option value={categoria}>{categoria}</option>}
            {categorias.map((c) => <option key={c} value={c}>{c}</option>)}
            <option value="__NEW__">+ Nueva categoría…</option>
          </select>
        ) : (
          <div className="flex items-center gap-1.5">
            <input autoFocus value={nuevaCat} onChange={(e) => setNuevaCat(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Escape") setNuevaCat(null); }}
              placeholder="Nombre de la categoría" className={inputCls} style={{ borderColor: COLORS.orange }} />
            <button onClick={() => {
                const v = nuevaCat.trim().replace(/\s+/g, " ").toUpperCase();
                if (v) {
                  // Si ya existe (aunque sea con otras tildes) se reutiliza en vez de duplicarla
                  const ya = categorias.find((c) => sinTildes(c) === sinTildes(v));
                  if (!ya) onAddCategoria(v);
                  setCategoria(ya || v);
                }
                setNuevaCat(null);
              }}
              className="text-xs font-semibold px-2.5 py-2 rounded-md text-white shrink-0" style={{ background: COLORS.orange }}>OK</button>
            <button onClick={() => setNuevaCat(null)} className="shrink-0"><X size={16} color={COLORS.slate} /></button>
          </div>
        )}
      </Field>

      <div className="grid grid-cols-2 gap-2">
        <Field label="Frecuencia">
          <select value={frecuencia} onChange={(e) => setFrecuencia(e.target.value)} className="w-full border rounded-md px-2 py-2 text-sm" style={inputStyle}>
            {FRECUENCIAS.map((f) => <option key={f} value={f}>{f}</option>)}
          </select>
        </Field>
        <Field label="Duración aprox.">
          <div className="flex gap-1.5">
            <input type="number" min="0" value={durVal} onChange={(e) => setDurVal(e.target.value)}
              className="w-16 border rounded-md px-2 py-2 text-sm outline-none" style={inputStyle} />
            <select value={durUni} onChange={(e) => setDurUni(e.target.value)} className="flex-1 border rounded-md px-2 py-2 text-sm" style={inputStyle}>
              {DURACION_UNIDADES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </div>
        </Field>
      </div>

      <Field label="Monitoreo de condición"
        hint="Actívalo si este plan aplica a activos críticos que quieres seguir en el tiempo (ej. cuarto de bombas, generador, transformador). No lo actives en planes de rutina que no requieren seguimiento (ej. un salón de clases).">
        <label className="flex items-center gap-2 text-sm cursor-pointer select-none">
          <input type="checkbox" checked={monitoreo} onChange={(e) => setMonitoreo(e.target.checked)}
            className="w-4 h-4" />
          Incluir los activos de este plan en el panel de monitoreo
        </label>
      </Field>

      <div className="border-t pt-3" style={bLine}>
        <p className="text-[10px] font-semibold uppercase tracking-wide mb-1" style={cSlate}>¿Dónde aplica?</p>
        <p className="text-[10px] mb-2" style={cSlate}>
          Una fila por ubicación; pueden ser de sedes distintas. La fecha de inicio es el día del primer mantenimiento
          en esa ubicación: desde ahí se proyecta el plan anual según la frecuencia, y no aparece como pendiente antes
          de ese mes. Si se deja vacía, se toma la primera ejecución real.
        </p>
        <div className="space-y-2">
          {rows.map((row, i) => (
            <FilaAplicacion key={row.id} row={row} index={i} sedes={data.sedes} canRemove={rows.length > 1}
              onChange={(id, patch) => setRows((p) => p.map((r) => (r.id === id ? { ...r, ...patch } : r)))}
              onRemove={(id) => setRows((p) => p.filter((r) => r.id !== id))} />
          ))}
        </div>
        <button onClick={() => setRows((p) => [...p, emptyRow()])} className="flex items-center gap-1.5 text-xs font-semibold mt-2" style={cOrange}>
          <Plus size={13} /> Agregar ubicación
        </button>
      </div>

      <button disabled={!tarea.trim()} onClick={submit}
        className="w-full py-2.5 rounded-md font-semibold text-sm text-white disabled:opacity-40" style={{ background: COLORS.orange }}>
        {initial ? "Guardar cambios" : "Crear plan"}
      </button>
    </div>
  );
}

function TarjetaPlan({ plan, sedes, onEdit, onDelete }) {
  const [verProc, setVerProc] = useState(false);
  const [verUbic, setVerUbic] = useState(false);
  const dur = DURACION_UNIDADES.find(([v]) => v === plan.duracionUnidad)?.[1] || plan.duracionUnidad;
  const aps = plan.aplicaciones || [];
  const resumenUbic = aps.length === 1 ? ubicacionTexto(sedes, aps[0]) : `${aps.length} ubicaciones`;

  return (
    <div className="border rounded-md p-3" style={cardStyle}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold" style={cChar}>{plan.tarea}</p>
          <div className="mt-1 flex items-center gap-1.5 flex-wrap">
            {plan.categoria && <Chip color={COLORS.orange}>{plan.categoria}</Chip>}
            {plan.monitoreo && <Chip color={COLORS.azul || COLORS.orange}>📈 Monitoreo</Chip>}
          </div>
          <p className="text-xs mt-1" style={cSlate}>{resumenUbic}</p>
          <div className="flex items-center gap-1.5 mt-1.5 flex-wrap">
            <Chip>{plan.frecuencia}</Chip>
            {plan.duracionValor ? <Chip>~{plan.duracionValor} {dur}</Chip> : null}
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button onClick={onEdit}><Pencil size={13} color={COLORS.slate} /></button>
          <DeleteBtn onConfirm={onDelete} />
        </div>
      </div>

      <div className="flex items-center gap-3 mt-2 flex-wrap">
        {(plan.procedimientoPasos || []).length > 0 && (
          <button onClick={() => setVerProc(!verProc)} className="flex items-center gap-1 text-[11px] font-semibold" style={cOrange}>
            {verProc ? <ChevronDown size={12} /> : <ChevronRight size={12} />} Procedimiento ({plan.procedimientoPasos.length} pasos)
          </button>
        )}
        {aps.length > 0 && (
          <button onClick={() => setVerUbic(!verUbic)} className="flex items-center gap-1 text-[11px] font-semibold" style={cOrange}>
            {verUbic ? <ChevronDown size={12} /> : <ChevronRight size={12} />} Activos relacionados ({aps.length})
          </button>
        )}
      </div>

      {verProc && (
        <div className="mt-2 pt-2.5" style={{ borderTop: `1px solid ${COLORS.line}` }}>
          <ChecklistEjecucion items={plan.procedimientoPasos} readOnly compacto />
        </div>
      )}
      {verUbic && (
        <div className="mt-2 pt-2.5 space-y-1" style={{ borderTop: `1px solid ${COLORS.line}` }}>
          {aps.map((ap, i) => (
            <div key={i} className="flex items-center justify-between text-xs gap-2">
              <span className="min-w-0 truncate" style={cChar}>{ubicacionTexto(sedes, ap)}</span>
              {ap.fechaInicial && <span className="font-semibold shrink-0" style={cOrange}>{ap.fechaInicial}</span>}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/* ============================================================================
   13. ADMIN · Programación (activar pendientes + calendario)
   ========================================================================= */

function FormActivar({ item, data, onConfirm, onClose, soloTecnico }) {
  const tecnicos = soloTecnico ? [soloTecnico] : tecnicosDeSede(data.usuarios, item.sedeId);
  const [tecnicoId, setTecnicoId] = useState(tecnicos[0]?.id || "");
  // La fecha de inicio del plan se propone solo si aún no pasó
  const [fecha, setFecha] = useState(item.fechaInicial && item.fechaInicial >= fmtDate(new Date()) ? item.fechaInicial : fmtDate(new Date()));
  const esPrev = item.tipo === "preventivo";
  // El preventivo hereda la duración de su plan; el correctivo se estima aquí
  const [durValor, setDurValor] = useState(item.duracionValor ?? 60);
  const [durUnidad, setDurUnidad] = useState(item.duracionUnidad || "minutos");
  const sem = semaforoDe(item);

  return (
    <div className="space-y-3">
      <div className="rounded-md p-3" style={{ background: COLORS.cream }}>
        <div className="flex items-center gap-1.5 mb-1"><TipoChip tipo={item.tipo} />{item.codigo && <span className="text-[10px] font-bold" style={cChar}>{item.codigo}</span>}</div>
        <p className="text-sm font-semibold" style={cChar}>{item.tarea}</p>
        <p className="text-xs" style={cSlate}>{ubicacionTexto(data.sedes, item)}</p>
        {esPrev ? (
          <p className="text-xs mt-1.5 flex items-center gap-1.5" style={cSlate}>
            Último mantenimiento: <span className="font-semibold" style={cChar}>{item.ultimoMantenimiento || "sin registro previo"}</span>
            <Semaforo item={item} showLabel />
          </p>
        ) : (
          <p className="text-xs mt-1.5" style={cSlate}>
            Solicitó <span className="font-semibold" style={cChar}>{usuarioNombre(data.usuarios, item.solicitanteId)}</span> · {item.fecha} {item.hora}
          </p>
        )}
      </div>

      <FotosEvidencia fotos={fotosSolicitudDe(item)} readOnly label="Fotos del solicitante" />

      {soloTecnico ? (
        <div className="text-xs rounded-md p-2.5" style={{ background: COLORS.cream, color: COLORS.slate }}>
          Quedará asignada a <span className="font-semibold" style={cChar}>{soloTecnico.nombre}</span>.
        </div>
      ) : (
        <Field label="Técnico asignado" hint={tecnicos.length === 0 ? "No hay técnicos con esta sede a cargo. Asígnala en Configuración → Usuarios." : `Técnicos con ${sedeNombre(data.sedes, item.sedeId)} a cargo.`}>
          <select value={tecnicoId} onChange={(e) => setTecnicoId(e.target.value)} className="w-full border rounded-md px-2 py-2 text-sm" style={inputStyle}>
            {tecnicos.length === 0 && <option value="">Sin técnicos disponibles</option>}
            {tecnicos.map((t) => <option key={t.id} value={t.id}>{t.nombre}</option>)}
          </select>
        </Field>
      )}

      <div className="grid grid-cols-2 gap-2">
        <Field label="Fecha programada">
          <input type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} className="w-full border rounded-md px-2 py-2 text-sm" style={inputStyle} />
        </Field>
        <Field label="Tiempo estimado" hint={esPrev ? "Viene del plan; puedes ajustarlo." : "Cuánto tomará atender la solicitud."}>
          <div className="flex gap-1.5">
            <input type="number" min="0" value={durValor} onChange={(e) => setDurValor(e.target.value)}
              className="w-16 border rounded-md px-2 py-2 text-sm outline-none" style={inputStyle} />
            <select value={durUnidad} onChange={(e) => setDurUnidad(e.target.value)}
              className="flex-1 border rounded-md px-1 py-2 text-sm" style={inputStyle}>
              {DURACION_UNIDADES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </div>
        </Field>
      </div>

      {/* Sin fecha no se puede programar: una actividad "programada" sin
          fecha queda en un estado imposible (no aparece en el calendario ni
          en Sin Programar). Antes solo se validaba el técnico. */}
      <button disabled={!tecnicoId || !fecha}
        onClick={() => { onConfirm({ tecnicoId, fecha, duracionValor: Number(durValor) || 0, duracionUnidad: durUnidad }); onClose(); }}
        className="w-full py-2.5 rounded-md font-semibold text-sm text-white disabled:opacity-40"
        style={{ background: esPrev ? COLORS.orange : COLORS.charcoal }}>
        {soloTecnico ? "Programar" : esPrev ? "Crear orden de trabajo" : "Programar atención"}
      </button>
      {!fecha && <p className="text-[10px] text-center" style={{ color: COLORS.rojo }}>Indica la fecha para poder programar.</p>}
    </div>
  );
}

function TarjetaAgenda({ act, data, onEditar, ocultarCosto, verValor, referencia }) {
  const esServicio = act.tipo === "servicio";
  const esPrev = act.tipo === "preventivo";
  const ver = useDetalle();
  // El técnico (vista sin costos) consulta los servicios externos, no los edita
  const editable = !!onEditar && !(esServicio && ocultarCosto);
  return (
    <div onClick={() => ver(ocultarCosto ? { ...act, ocultarCosto: true } : act)} title="Ver detalle completo"
      className="border rounded-md p-2.5 cursor-pointer hover:shadow-sm transition-shadow"
      style={{ ...cardStyle, borderLeft: `3px solid ${tipoMeta(act.tipo).color}` }}>
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 min-w-0">
          <TipoChip tipo={act.tipo} />
          <span className="text-[10px] font-bold px-1.5 py-0.5 rounded text-white shrink-0" style={{ background: sedeColor(data.sedes, act.sedeId) }}>{act.codigo}</span>
          <Clip item={act} />
        </div>
        <span className="flex items-center gap-1.5 shrink-0">
          <EstadoChip estado={act.estado} />
          <Info size={13} color={COLORS.slate} />
        </span>
      </div>
      {CRITICIDAD[act.criticidad] && (
        <div className="mt-1.5">
          <Chip color={CRITICIDAD[act.criticidad].color}>Criticidad: {CRITICIDAD[act.criticidad].label}</Chip>
        </div>
      )}
      <p className="text-xs font-semibold mt-1" style={cChar}>{act.tarea}</p>
      <p className="text-[10px] mt-0.5" style={cSlate}>{ubicacionTexto(data.sedes, act)}</p>
      {minutosDe(act) > 0 && (
        <p className="text-[10px] mt-1 flex items-center gap-1 font-semibold" style={cOrange}>
          <Clock size={10} /> {cargaTexto(minutosDe(act))}
          {act.estado === "completada" ? <span style={cSlate}>· ejecutada</span> : <span style={cSlate}>· estimado</span>}
        </p>
      )}
      <div className="flex items-center justify-between gap-2 mt-1">
        <p className="text-[10px] min-w-0 truncate" style={cSlate}>
          {esServicio
            ? (act.proveedor || "Sin proveedor")
            : usuarioNombre(data.usuarios, act.tecnicoId)}
          {!esPrev && !esServicio && act.solicitanteId ? ` · Solicitó: ${usuarioNombre(data.usuarios, act.solicitanteId)}` : ""}
        </p>
        {(() => {
          /* Valor de la actividad (supervisor y usuario; el técnico no lo ve):
             servicio = su valor; preventivo/correctivo = materiales usados de
             bodega más lo planificado o pedido que sigue abierto. */
          if (!verValor && !(esServicio && !ocultarCosto)) return null;
          if (esServicio) return costoServicio(act) > 0
            ? <span className="text-[11px] font-bold shrink-0" style={cOrange}>{money(costoServicio(act))}</span> : null;
          const v = referencia ? valorOrden(act, referencia, data.servicios || []) : { total: costoConsumos(act), usado: costoConsumos(act), pedido: 0, servicio: 0 };
          return v.total > 0 ? (
            <span className="text-[11px] font-bold shrink-0" style={cOrange}
              title={`Materiales: usado ${money(v.usado)} · planificado o pedido ${money(v.pedido)}${v.servicio > 0 ? ` · servicio aparte ${money(v.servicio)}` : ""}`}>{money(v.total)}</span>
          ) : null;
        })()}
      </div>
      {editable && (
        <button onClick={(e) => { e.stopPropagation(); onEditar(act); }} title="Abrir para ejecutar o editar"
          className="mt-2 w-full flex items-center justify-center gap-1.5 py-1.5 rounded-md border text-xs font-semibold bg-white"
          style={{ borderColor: COLORS.orange, color: COLORS.orange }}>
          <Pencil size={15} /> Abrir orden
        </button>
      )}
    </div>
  );
}

/* Minutos estimados de una actividad, para poder sumar la carga de un día. */
function minutosDe(a) {
  const v = Number(a?.duracionValor) || 0;
  if (!v) return 0;
  const u = a.duracionUnidad || "minutos";
  return u === "horas" ? v * 60 : u === "dias" ? v * 480 : v;   // jornada = 8 h
}

/* Formato corto de una carga en minutos: 45m · 2h · 2h 30m */
function cargaTexto(min) {
  if (!min) return "";
  const h = Math.floor(min / 60), m = Math.round(min % 60);
  if (h === 0) return `${m}m`;
  return m === 0 ? `${h}h` : `${h}h ${m}m`;
}

/* En espera con la fecha ya vencida (o de hoy): no es carga de ese día. Sale del calendario y se ve en "En espera";
   si tiene una fecha futura, se mantiene en el calendario. */
const esperaSinFecha = (a) => a.tipo !== "servicio" && a.estado === "espera" && (a.fechaProgramada || "") <= fmtDate(new Date());

/* Desde cuándo está en espera: el último cambio a ese estado; sin él, la última anotación de la bitácora. */
function diasEnEspera(o) {
  const cambio = (o.log || []).filter((l) => l.titulo === "Estado" && String(l.detalle || "").endsWith(`→ ${ESTADOS.espera.label}`)).pop();
  const ult = leerRegistro(o.observaciones).filter((e) => e.fecha).map(claveRegistro).sort().pop();
  const desde = (cambio?.sello || ult || o.fechaProgramada || "").slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(desde)) return null;
  return Math.max(0, Math.round((new Date(`${fmtDate(new Date())}T00:00:00`) - new Date(`${desde}T00:00:00`)) / 86400000));
}

/* Árbol por sede para las órdenes que no están en el ciclo de programación (en espera e infraestructura).
   items: [{ o, dias, nota }] ya ordenados. */
function ArbolPorSede({ titulo, color, items, sedes, todosLosSedes, onEditar, onReprogramar, ocultarCosto }) {
  const [abiertas, setAbiertas] = useState({});
  if (!items.length) return null;
  const hoy = fmtDate(new Date());
  return (
    <>
      <SectionTitle count={items.length}>{titulo}</SectionTitle>
      <div className="space-y-1">
        {sedes.map((sede) => {
          const propias = items.filter((i) => i.o.sedeId === sede.id);
          if (!propias.length) return null;
          const abierta = !!abiertas[sede.id];
          return (
            <div key={sede.id} className="border rounded-md overflow-hidden" style={cardStyle}>
              <button type="button" onClick={() => setAbiertas((a) => ({ ...a, [sede.id]: !abierta }))} aria-expanded={abierta}
                className="w-full flex items-center gap-1.5 px-1.5 py-1" style={{ background: abierta ? COLORS.cream : "white" }}>
                {abierta ? <ChevronDown size={12} color={COLORS.charcoal} /> : <ChevronRight size={12} color={COLORS.charcoal} />}
                <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ background: sedeColor(todosLosSedes, sede.id) }} />
                <span className="text-[11px] font-bold flex-1 text-left truncate" style={cChar}>{sede.nombre}</span>
                <Chip color={color}>{propias.length}</Chip>
              </button>
              {abierta && propias.map(({ o, dias, nota }) => (
                <div key={o.id} className="flex items-start gap-1 px-1.5 py-1" style={{ borderTop: `1px solid ${COLORS.line}`, borderLeft: `3px solid ${color}` }}>
                  <button type="button" disabled={!onEditar} onClick={() => onEditar?.(o)} className="flex-1 min-w-0 text-left text-[10px] leading-tight">
                    <span className="flex items-center gap-1 flex-wrap">
                      <b style={cChar}>{o.codigo}</b>
                      <Clip item={o} />
                      {nota && <span className="font-semibold" style={{ color: nota === "material listo" ? COLORS.verde : color }}>{nota}</span>}
                      {dias != null && <span style={cSlate}>· {dias === 0 ? "hoy" : `${dias} día${dias === 1 ? "" : "s"}`}</span>}
                      {o.estado === "espera" && (o.fechaProgramada || "") > hoy && <span style={cSlate}>· sigue el {fmtDMY(o.fechaProgramada)}</span>}
                    </span>
                    <span className="block break-words" style={cChar}>{o.tarea}</span>
                  </button>
                  {onReprogramar && (
                    <button type="button" onClick={() => onReprogramar(o)} title="Reprogramar" aria-label={`Reprogramar ${o.codigo}`}
                      className="shrink-0 text-[10px] font-semibold" style={cOrange}>Reprogramar</button>
                  )}
                  <BotonDetalle item={ocultarCosto ? { ...o, ocultarCosto: true } : o} size={12} />
                </div>
              ))}
            </div>
          );
        })}
      </div>
    </>
  );
}

/* Los dos bloques bajo Pendientes: En espera e Infraestructura (abiertas; lo de infraestructura solo sale ahí). */
function BloquesFueraDeCiclo({ data, sedes, fCrit, onEditar, acciones, ocultarCosto }) {
  const [repro, setRepro] = useState(null);   // orden en espera que se está reprogramando
  const ids = sedes.map((s) => s.id);
  const visible = (o) => ids.includes(o.sedeId) && pasaCriticidad(fCrit)(o);
  const correctivos = (data.solicitudes || []).map((s) => ({ ...s, tipo: "correctivo", tarea: s.descripcion })).filter(visible);
  const masAntiguas = (a, b) => (b.dias ?? 0) - (a.dias ?? 0);
  const enEspera = [
    ...(data.ordenes || []).map((o) => ({ ...o, tipo: "preventivo" })).filter(visible),
    ...correctivos.filter((o) => !esInfra(o)),
  ].filter((o) => o.estado === "espera")
    .map((o) => ({ o, dias: diasEnEspera(o), nota: o.motivoEspera || "sin motivo" })).sort(masAntiguas);
  const hoy = new Date(`${fmtDate(new Date())}T00:00:00`);
  const infra = correctivos.filter((o) => esInfra(o) && !ESTADOS_CERRADOS.includes(o.estado))
    .map((o) => ({ o, dias: o.fecha ? Math.max(0, Math.round((hoy - new Date(`${o.fecha}T00:00:00`)) / 86400000)) : null }))
    .sort(masAntiguas);
  const comun = { sedes, todosLosSedes: data.sedes, onEditar, ocultarCosto };
  return (
    <>
      <ArbolPorSede titulo="En espera" color={COLORS.ambar} items={enEspera} onReprogramar={acciones ? setRepro : undefined} {...comun} />
      {repro && (
        <Modal title="Reprogramar actividad" onClose={() => setRepro(null)} wide>
          <FormReprogramar item={repro} data={data} usuario={acciones.usuario} onClose={() => setRepro(null)}
            onConfirm={({ fechaProgramada, estado, registro, momento }) => {
              acciones.updateActividad(repro, {
                fechaProgramada, estado, ...(estado === "espera" ? {} : { motivoEspera: "" }),
                reprogramaciones: [...(repro.reprogramaciones || []), registro],
              }, { comentario: {
                texto: `Reprogramada: ${registro.motivo}${registro.detalle ? ` · ${registro.detalle}` : ""}`,
                etiqueta: estado === "espera" ? "espera" : "", momento,
              } });
            }} />
        </Modal>
      )}
      <ArbolPorSede titulo="Infraestructura" color="#7B5EA7" items={infra} {...comun} />
    </>
  );
}

/* Calendario mensual de la agenda. Se puede acotar a un grupo de sedes
   (técnico) y preseleccionar un responsable para que vea primero lo suyo. */
function Calendario({ data, sedes, tecnicoDefault, onEditar, ocultarCosto, verValor, fCrit = "todas", onFCrit, extraCabecera }) {
  const sedesVista = sedes || data.sedes;
  const sedeIds = sedesVista.map((s) => s.id);

  const [ancla, setAncla] = useState(new Date());
  const [fSede, setFSede] = useState("todas");
  const [fTecnico, setFTecnico] = useState(tecnicoDefault || "todos");
  const [fTipo, setFTipo] = useState("todos");
  const [diaModal, setDiaModal] = useState(null);

  const agenda = useMemo(() => {
    const enAlcance = (x) => sedeIds.includes(x.sedeId);
    const pre = data.ordenes.filter(enAlcance).map((o) => ({ ...o, tipo: "preventivo" }));
    const cor = data.solicitudes.filter((s) => s.fechaProgramada && enAlcance(s) && !esInfra(s)).map((s) => ({ ...s, tipo: "correctivo", tarea: s.descripcion }));
    // Los servicios externos se agendan por su fecha programada
    const srv = (data.servicios || []).filter((x) => x.fecha && enAlcance(x)).map((x) => ({
      ...x, tipo: "servicio", tarea: tituloServicio(x), fechaProgramada: x.fecha, tecnicoId: "",
    }));
    return [...pre, ...cor, ...srv];
  }, [data.ordenes, data.solicitudes, data.servicios, sedeIds.join(",")]);

  const tecnicos = data.usuarios.filter((u) => u.rol === "tecnico");

  /* Materiales por sede en el mes visible: usado = consumo de bodega del mes
     (lo mismo que Presupuesto); presupuesto = el mensual de la sede; por usar
     = lo pedido y aún abierto en órdenes del mes sin cerrar (stock del kardex
     o compra con su precio). Rojo si lo por usar no cabe en lo disponible. */
  const referencia = useMemo(() => referenciasDe(data), [data]);
  const mesVista = fmtDate(ancla).slice(0, 7);
  const matSede = useMemo(() => {
    const m = {};
    sedesVista.forEach((s) => {
      const p = presupuestoSedeMes(data, s.id, mesVista);
      m[s.id] = { usado: p.gastado, presupuesto: p.presupuesto, porUsar: 0 };
    });
    agenda.forEach((a) => {
      if (a.tipo === "servicio" || a.estado === "completada" || !(a.fechaProgramada || "").startsWith(mesVista) || !m[a.sedeId]) return;
      m[a.sedeId].porUsar += valorMaterialesOrden(a, referencia).pedido;
    });
    return m;
  }, [data, agenda, referencia, mesVista, sedesVista]);

  /* Los servicios externos no tienen técnico asignado (los ejecuta un
     proveedor), así que el filtro de técnico no los oculta: todos los
     perfiles ven en su calendario los servicios programados de sus sedes. */
  const filtrada = agenda.filter((a) =>
    (fSede === "todas" || a.sedeId === fSede) &&
    (fTecnico === "todos" || a.tipo === "servicio" || a.tecnicoId === fTecnico) &&
    (fTipo === "todos" || a.tipo === fTipo) &&
    pasaCriticidad(fCrit)(a)
  );

  const porFecha = useMemo(() => {
    const m = {};
    filtrada.forEach((a) => { if (a.fechaProgramada && !esperaSinFecha(a)) (m[a.fechaProgramada] = m[a.fechaProgramada] || []).push(a); });
    return m;
  }, [filtrada]);

  const shift = (d) => { const n = new Date(ancla); n.setMonth(n.getMonth() + d); setAncla(n); };

  const semanas = useMemo(() => {
    const y = ancla.getFullYear(), m = ancla.getMonth();
    const inicio = (new Date(y, m, 1).getDay() + 6) % 7;
    const dias = new Date(y, m + 1, 0).getDate();
    const cells = Array(inicio).fill(null);
    for (let d = 1; d <= dias; d++) cells.push(new Date(y, m, d));
    while (cells.length % 7) cells.push(null);
    return cells;
  }, [ancla]);

  const hoyStr = fmtDate(new Date());
  const titulo = `${MESES[ancla.getMonth()]} ${ancla.getFullYear()}`;
  const selectCls = "text-xs border rounded-md px-2 py-1.5 bg-white";

  // Carga total del mes visible, para dar contexto al encabezado
  const cargaMes = semanas.reduce((acc, d) => {
    if (!d) return acc;
    return acc + (porFecha[fmtDate(d)] || [])
      .filter((a) => a.estado !== "completada")
      .reduce((s, a) => s + minutosDe(a), 0);
  }, 0);

  return (
    <div>
      <div className="flex items-center justify-between mb-3 flex-wrap gap-2">
        <div className="flex items-center gap-1.5">
          <button onClick={() => shift(-1)} className="w-7 h-7 rounded-md border flex items-center justify-center bg-white" style={bLine}><ChevronLeft size={14} color={COLORS.charcoal} /></button>
          <p className="text-sm font-bold capitalize text-center" style={{ color: COLORS.charcoal, minWidth: 130 }}>{titulo}</p>
          <button onClick={() => shift(1)} className="w-7 h-7 rounded-md border flex items-center justify-center bg-white" style={bLine}><ChevronRight size={14} color={COLORS.charcoal} /></button>
          <button onClick={() => setAncla(new Date())} className="text-[11px] font-semibold px-2 py-1 rounded-md border bg-white" style={{ borderColor: COLORS.line, color: COLORS.slate }}>Hoy</button>
          {extraCabecera}
        </div>
        {cargaMes > 0 && (
          <Chip color={COLORS.orange}><Clock size={10} /> {cargaTexto(cargaMes)} por ejecutar</Chip>
        )}
      </div>

      {/* Sedes como botones: es el filtro que más se usa en campo */}
      {sedesVista.length > 1 && (
        <div className="flex items-center gap-1.5 mb-2 flex-wrap">
          <button onClick={() => setFSede("todas")}
            className="text-[11px] font-semibold px-2.5 py-1.5 rounded-md border"
            style={{
              background: fSede === "todas" ? COLORS.charcoal : "white",
              color: fSede === "todas" ? "white" : COLORS.slate,
              borderColor: fSede === "todas" ? COLORS.charcoal : COLORS.line,
            }}>
            Todas
          </button>
          {sedesVista.map((s) => {
            const activa = fSede === s.id;
            const col = sedeColor(data.sedes, s.id);
            return (
              <button key={s.id} onClick={() => setFSede(activa ? "todas" : s.id)}
                className="flex items-center gap-1.5 text-[11px] font-semibold px-2.5 py-1.5 rounded-md border"
                style={{
                  background: activa ? `${col}18` : "white",
                  color: activa ? col : COLORS.slate,
                  borderColor: activa ? col : COLORS.line,
                }}>
                <span className="w-2 h-2 rounded-full shrink-0" style={{ background: col }} />
                <span className="text-left leading-tight">
                  {s.nombre}
                  {!ocultarCosto && matSede[s.id] && (matSede[s.id].usado > 0 || matSede[s.id].porUsar > 0 || matSede[s.id].presupuesto > 0) && (() => {
                    const mt = matSede[s.id];
                    const excede = mt.porUsar > mt.presupuesto - mt.usado;
                    return (
                      <span className="block text-[9px] font-normal whitespace-nowrap" style={cSlate}
                        title={`Materiales del mes: usado ${money(mt.usado)} de un presupuesto de ${money(mt.presupuesto)}; por usar ${money(mt.porUsar)} (disponible ${money(mt.presupuesto - mt.usado)})`}>
                        {money(mt.usado)} / {money(mt.presupuesto)} – <b style={{ color: excede ? COLORS.rojo : COLORS.verde }}>{money(mt.porUsar)}</b>
                      </span>
                    );
                  })()}
                </span>
              </button>
            );
          })}
        </div>
      )}

      <div className="flex items-center gap-1.5 mb-3 flex-wrap">
        <Filter size={12} color={COLORS.slate} />
        <select value={fTipo} onChange={(e) => setFTipo(e.target.value)} className={selectCls} style={inputStyle}>
          <option value="todos">Todo tipo</option>
          <option value="preventivo">Preventivos</option>
          <option value="correctivo">Correctivos</option>
          <option value="servicio">Servicios</option>
        </select>
        <select value={fTecnico} onChange={(e) => setFTecnico(e.target.value)} className={selectCls} style={inputStyle}>
          <option value="todos">Todos los técnicos</option>
          {tecnicoDefault && <option value={tecnicoDefault}>Solo mis actividades</option>}
          {tecnicos.filter((t) => t.id !== tecnicoDefault).map((t) => <option key={t.id} value={t.id}>{t.nombre}</option>)}
        </select>
        {onFCrit && <FiltroCriticidad value={fCrit} onChange={onFCrit} />}
      </div>

      <div>
        <div className="grid grid-cols-7 gap-1 mb-1">
          {DIAS_SEMANA.map((d, i) => <div key={i} className="text-center text-[10px] font-semibold" style={cSlate}>{d}</div>)}
        </div>
        <div className="grid grid-cols-7 gap-1">
          {semanas.map((d, i) => {
            if (!d) return <div key={i} />;
            const k = fmtDate(d);
            const dia = porFecha[k] || [];
            const sedesDia = [...new Set(dia.map((o) => o.sedeId))];
            const listas = dia.filter((a) => a.estado === "completada");
            const pendientes = dia.filter((a) => a.estado !== "completada");
            // La carga que sirve para planificar es la de lo que aún falta hacer
            const carga = pendientes.reduce((s, a) => s + minutosDe(a), 0);
            const hoy = k === hoyStr;
            return (
              <button key={i} onClick={() => dia.length && setDiaModal(k)}
                className="rounded-md border p-1 flex flex-col items-center justify-start"
                style={{
                  minHeight: 74,
                  borderColor: hoy ? COLORS.orange : COLORS.line,
                  background: dia.length ? COLORS.cream : "white",
                }}>
                <span className="text-[10px] font-semibold" style={{ color: hoy ? COLORS.orange : COLORS.charcoal }}>{d.getDate()}</span>
                {sedesDia.length > 0 && (
                  <div className="flex gap-0.5 mt-0.5 flex-wrap justify-center">
                    {sedesDia.slice(0, 4).map((sid) => <span key={sid} className="w-1.5 h-1.5 rounded-full" style={{ background: sedeColor(data.sedes, sid) }} />)}
                  </div>
                )}
                {dia.length > 0 && (
                  <div className="flex flex-col items-center gap-0.5 mt-0.5 w-full">
                    <div className="flex items-center gap-1 flex-wrap justify-center">
                      {pendientes.length > 0 && (
                        <span className="text-[9px] font-bold px-1 rounded" style={{ background: `${COLORS.ambar}30`, color: COLORS.charcoal }}
                          title={`${pendientes.length} pendiente(s)`}>
                          {pendientes.length} pend.
                        </span>
                      )}
                      {listas.length > 0 && (
                        <span className="text-[9px] font-bold px-1 rounded" style={{ background: `${COLORS.verde}25`, color: COLORS.verde }}
                          title={`${listas.length} completada(s)`}>
                          {listas.length} ✓
                        </span>
                      )}
                    </div>
                    {carga > 0 && (
                      <span className="text-[9px] font-bold leading-tight" style={cOrange}>{cargaTexto(carga)}</span>
                    )}
                  </div>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {diaModal && (
        <Modal title={`Actividades del ${diaModal}`} onClose={() => setDiaModal(null)} wide>
          {(() => {
            const dia = porFecha[diaModal] || [];
            const listas = dia.filter((a) => a.estado === "completada");
            const pend = dia.filter((a) => a.estado !== "completada");
            const carga = pend.reduce((s, a) => s + minutosDe(a), 0);
            const cargaHecha = listas.reduce((s, a) => s + minutosDe(a), 0);
            return (
              <>
                <div className="flex items-center gap-1.5 mb-2.5 flex-wrap">
                  {pend.length > 0 && (
                    <Chip color={COLORS.ambar}>{pend.length} pendiente{pend.length === 1 ? "" : "s"}{carga > 0 ? ` · ${cargaTexto(carga)}` : ""}</Chip>
                  )}
                  {listas.length > 0 && (
                    <Chip color={COLORS.verde}>{listas.length} completada{listas.length === 1 ? "" : "s"}{cargaHecha > 0 ? ` · ${cargaTexto(cargaHecha)}` : ""}</Chip>
                  )}
                </div>
                <div className="space-y-2">
                  {dia.map((a) => <TarjetaAgenda key={a.id} act={a} data={data} onEditar={onEditar} ocultarCosto={ocultarCosto} verValor={verValor} referencia={referencia} />)}
                </div>
              </>
            );
          })()}
        </Modal>
      )}
    </div>
  );
}

/* La criticidad solo existe en los correctivos: al elegir una, quedan solo
   los correctivos con esa criticidad, tanto en la lista como en el calendario. */
const pasaCriticidad = (fCrit) => (a) => fCrit === "todas" || a.criticidad === fCrit;

function FiltroCriticidad({ value, onChange }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)}
      className="border rounded-md px-2 py-1.5 text-xs bg-white" style={inputStyle} title="Filtrar por criticidad">
      <option value="todas">Toda criticidad</option>
      {CRITICIDAD_IDS.map((c) => <option key={c} value={c}>{CRITICIDAD[c].label}</option>)}
    </select>
  );
}

function PanelProgramacion({ data, sedes, pendientes, onActivar, onPlanificar, tecnicoDefault, nota, onEditar, acciones, ocultarCosto, verValor, extraCabecera }) {
  const [fCrit, setFCrit] = useState("todas");
  const pendientesVista = pendientes.filter(pasaCriticidad(fCrit));
  return (
    <div className="mt-4 flex flex-col lg:flex-row gap-4">
      <div className="w-full lg:w-1/3 xl:w-1/4 leading-tight">
        <SectionTitle count={pendientesVista.length}>Pendientes</SectionTitle>
        <p className="text-[9px] leading-tight mb-1.5" style={cSlate}>{nota}</p>
        <ArbolPendientes sedes={sedes} todosLosSedes={data.sedes} usuarios={data.usuarios}
          pendientes={pendientesVista} onActivar={onActivar} onPlanificar={onPlanificar} ocultarCosto={ocultarCosto} />
        <BloquesFueraDeCiclo data={data} sedes={sedes} fCrit={fCrit} onEditar={onEditar} acciones={acciones} ocultarCosto={ocultarCosto} />
      </div>
      <div className="w-full lg:w-2/3 xl:w-3/4">
        <SectionTitle>Calendario de programación</SectionTitle>
        <Calendario data={data} sedes={sedes} tecnicoDefault={tecnicoDefault} onEditar={onEditar} ocultarCosto={ocultarCosto}
          fCrit={fCrit} onFCrit={setFCrit} extraCabecera={extraCabecera} verValor={verValor} />
      </div>
    </div>
  );
}

function AdminProgramacion({ data, persist, persistYa, user, foco }) {
  const novedad = useReportarNovedad(data, persistYa, user);
  const [activar, setActivar] = useState(null);
  const [ejecutar, setEjecutar] = useState(null);   // orden abierta para ejecutar/editar
  const [planificar, setPlanificar] = useState(null); // correctivo sin programar: materiales
  // Solicitud que llega desde una notificación: se abre una sola vez
  const [focoAplicado, setFocoAplicado] = useState(null);
  if (foco && foco.ts !== focoAplicado) {
    setFocoAplicado(foco.ts);
    const f = focoProgramacion(data, foco.id);
    if (f?.activar) setActivar(f.activar);
    if (f?.ejecutar) setEjecutar(f.ejecutar);
  }
  const acciones = useAcciones(data, persist, user);
  const pendientes = getPendientes(data);

  /* La tarjeta abierta debe reflejar los cambios ya guardados (materiales,
     checklist, foto), así que se relee del estado en cada render. */
  const enEdicion = ejecutar
    ? (ejecutar.tipo === "preventivo" ? data.ordenes.find((o) => o.id === ejecutar.id)
      : ejecutar.tipo === "servicio" ? (data.servicios || []).find((x) => x.id === ejecutar.id)
      : data.solicitudes.find((x) => x.id === ejecutar.id))
    : null;

  const confirmar = ({ tecnicoId, fecha, duracionValor, duracionUnidad }) => {
    const item = activar;
    // Red de seguridad: sin fecha se asigna el técnico pero sigue pendiente
    const estadoNuevo = fecha ? "programada" : "pendiente";
    if (item.tipo === "correctivo") {
      persist((data) => ({
        ...data,
        solicitudes: data.solicitudes.map((s) =>
          s.id === item.solicitudId ? { ...s, tecnicoId, fechaProgramada: fecha, duracionValor, duracionUnidad, estado: estadoNuevo,
            observaciones: conRegistro(s.observaciones, [lineaRegistro(user?.nombre, `Activada · Responsable: ${usuarioNombre(data.usuarios, tecnicoId)}${fecha ? ` · Programada para ${fmtDMY(fecha)}` : " · sin fecha"}`, undefined, momentoDeProgramacion(fecha))]) } : s),
      }));
    } else {
      const orden = {
        id: uid("ot"), codigo: "",
        planId: item.planId, tarea: item.tarea, checklist: checklistDesdePasos(item.procedimientoPasos),
        categoria: item.categoria, frecuencia: item.frecuencia,
        duracionValor, duracionUnidad,
        sedeId: item.sedeId, faseId: item.faseId, activoId: item.activoId,
        tecnicoId, fechaProgramada: fecha, fechaCompletada: "",
        estado: "programada", foto: "",
        observaciones: lineaRegistro(user?.nombre, `Orden creada desde el plan · Responsable: ${usuarioNombre(data.usuarios, tecnicoId)} · Programada para ${fmtDMY(fecha)}`, undefined, momentoDeProgramacion(fecha)),
        materiales: [], materialesEstado: "", consumos: [], createdAt: fmtDate(new Date()),
      };
      persist((data) => { const n = siguienteNumero(data, "OT"); return { ...data, ordenes: [...data.ordenes, { ...orden, codigo: codigoDe("OT", n) }], otCounter: n + 1 }; });
    }
    setActivar(null);
  };

  return (
    <div>
      <PanelProgramacion data={data} sedes={data.sedes} pendientes={pendientes} onActivar={setActivar}
        onEditar={setEjecutar} acciones={acciones} verValor onPlanificar={(p) => setPlanificar(p.solicitudId)}
        extraCabecera={(
          <button onClick={() => novedad.setNuevo(true)}
            className="ml-1 flex items-center gap-1 text-[11px] font-semibold px-2.5 py-1 rounded-md border bg-white"
            style={{ borderColor: COLORS.orange, color: COLORS.orange }}>
            <Plus size={12} /> Reportar novedad
          </button>
        )}
        nota="Preventivos y correctivos sin programar (se activan aquí) y servicios externos ya agendados." />
      {novedad.msg && (
        <div className="text-sm rounded-md p-3 mt-3 flex items-center gap-2" style={{ background: `${COLORS.verde}15`, color: COLORS.verde }}>
          <CheckCircle2 size={16} /> {novedad.msg}
        </div>
      )}
      {novedad.nuevo && (
        <ModalReportarNovedad data={data} sedes={data.sedes} user={user} elegirSolicitante
          onSubmit={novedad.crearCorrectivo} onClose={() => novedad.setNuevo(false)} />
      )}

      {planificar && <ModalPlanificar data={data} acciones={acciones} solicitudId={planificar} supervisor onClose={() => setPlanificar(null)} />}

      {activar && (
        <Modal title="Activar actividad" onClose={() => setActivar(null)}>
          <FormActivar item={activar} data={data} onConfirm={confirmar} onClose={() => setActivar(null)} />
        </Modal>
      )}

      {enEdicion && (
        <Modal title={`Ejecutar ${enEdicion.codigo}`} onClose={() => setEjecutar(null)} wide>
          <TarjetaActividad
            item={{
              ...enEdicion,
              tipo: ejecutar.tipo,
              tarea: ejecutar.tipo === "correctivo" ? enEdicion.descripcion
                : ejecutar.tipo === "servicio" ? enEdicion.trabajo : enEdicion.tarea,
              fechaProgramada: ejecutar.tipo === "servicio" ? enEdicion.fecha : enEdicion.fechaProgramada,
            }}
            data={data} acciones={acciones} rol="admin" abiertoInicial permitirReasignar onCompletada={() => setEjecutar(null)} />
        </Modal>
      )}
    </div>
  );
}

/* Alta directa de un correctivo por el supervisor (Actividades → Correctivos
   y Programación): mismo formulario y mismo guardado en los dos lugares. */
function useReportarNovedad(data, persistYa, user) {
  const [nuevo, setNuevo] = useState(false);
  const [msg, setMsg] = useState("");

  /* Alta directa de un correctivo: útil cuando la novedad llega por teléfono,
     por radio o la detecta el propio supervisor en recorrido. Nace pendiente,
     igual que una solicitud del usuario, para que pase por Programación. */
  const crearCorrectivo = async (form) => {
    const nueva = {
      id: uid("sol"), codigo: "",
      sedeId: form.sedeId, faseId: form.faseId, activoId: form.activoId,
      descripcion: form.descripcion, criticidad: form.criticidad || "", area: form.area || "",
      solicitanteId: form.solicitanteId || user.id, ...altaNovedad(form, user, data.usuarios),
      // El técnico de la sede queda asignado desde el reporte; sin fecha aún
      estado: "pendiente",
      tecnicoId: form.area ? "" : (tecnicosDeSede(data.usuarios, form.sedeId)[0]?.id || ""),
      fechaProgramada: "", fechaCompletada: "",
      foto: "", ...patchFotosSolicitud(form.fotos || []), resolucion: "",
      materiales: [], materialesEstado: "",
      consumos: [], reprogramaciones: [], calificacion: 0, comentarioCalif: "",
    };
    setMsg("Enviando…");
    let codigo = "";
    const ok = await persistYa((data) => {
      const n = siguienteNumero(data, "SOL");
      codigo = codigoDe("SOL", n);
      return { ...data, solicitudes: [{ ...nueva, codigo }, ...data.solicitudes], solCounter: n + 1 };
    });
    setMsg(ok
      ? `Novedad ${codigo} reportada. Queda pendiente de programación.`
      : "No se pudo enviar: revisa tu conexión y vuelve a intentarlo.");
    setTimeout(() => setMsg(""), ok ? 4000 : 8000);
  };
  return { nuevo, setNuevo, msg, crearCorrectivo };
}

/* ============================================================================
   15. Presupuesto  (visible para admin y supervisor cliente)
   ========================================================================= */

function VistaPresupuesto({ data, mes, onMesChange }) {
  const g = presupuestoGlobalMes(data, mes);
  const [detalle, setDetalle] = useState(null);

  const historico = useMemo(() => {
    const out = [];
    const [y, m] = mes.split("-").map(Number);
    for (let i = 5; i >= 0; i--) {
      const d = new Date(y, m - 1 - i, 1);
      const k = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`;
      const gm = presupuestoGlobalMes(data, k);
      out.push({ mes: MESES[d.getMonth()].slice(0, 3), gastado: Number(gm.gastado.toFixed(2)), presupuesto: gm.presupuesto });
    }
    return out;
  }, [data, mes]);

  // El detalle usa el mismo costo que la barra (consumo de bodega)
  const actividadesDetalle = detalle
    ? actividadesDeSedeMes(data, detalle, mes).filter((a) => costoConsumos(a) > 0)
    : [];

  /* Acumulado del período: suma mes a mes desde el primer mes con actividad
     registrada hasta el mes elegido. No arranca en enero por defecto porque
     si el servicio empezó en agosto, los meses previos solo sumarían ceros y
     distorsionarían el porcentaje de presupuesto consumido. */
  const acumulado = useMemo(() => {
    const [y, m] = mes.split("-").map(Number);
    const inicio = primerMesConDatos(data, null);
    const [yIni, mIni] = inicio ? inicio.split("-").map(Number) : [y, 1];
    // Si el mes elegido es anterior al arranque, solo se muestra ese mes
    const desdeMes = (yIni === y) ? Math.min(mIni, m) : 1;

    let presupuesto = 0, gastado = 0, servicios = 0;
    const serie = [];
    for (let i = desdeMes; i <= m; i++) {
      const k = `${y}-${String(i).padStart(2, "0")}`;
      const gm = presupuestoGlobalMes(data, k);
      presupuesto += gm.presupuesto;
      gastado += gm.gastado;
      servicios += gm.costoServicios || 0;
      serie.push({ mes: MESES[i - 1].slice(0, 3), acumulado: Number(gastado.toFixed(2)) });
    }
    return {
      anio: y, desdeMes, meses: m - desdeMes + 1,
      presupuesto, gastado, servicios, serie,
      disponible: presupuesto - gastado,
      pct: presupuesto > 0 ? (gastado / presupuesto) * 100 : 0,
    };
  }, [data, mes]);

  return (
    <div className="mt-4 space-y-4">
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <p className="text-xs" style={cSlate}>
          Presupuesto de <span className="font-semibold" style={cChar}>{money(PRESUPUESTO_MENSUAL_SEDE)}</span> por sede al mes.
        </p>
        <MesSelector mes={mes} onChange={onMesChange} />
      </div>

      <div className="grid grid-cols-2 lg:grid-cols-3 gap-3">
        <Stat label="Presupuesto total" value={money(g.presupuesto)} icon={<Wallet size={14} />} color={COLORS.charcoal} sub={`${data.sedes.length} sedes`} />
        <Stat label="Gastado" value={money(g.gastado)} icon={<DollarSign size={14} />} color={COLORS.orange} sub={`${g.pct.toFixed(0)}% del total`} />
        <Stat label="Disponible" value={money(g.disponible)} icon={<TrendingUp size={14} />} color={g.disponible >= 0 ? COLORS.verde : COLORS.rojo}
          sub={g.excedidas > 0 ? `${g.excedidas} sede(s) excedida(s)` : g.enRiesgo > 0 ? `${g.enRiesgo} sede(s) en riesgo` : "Todo en orden"} />
      </div>

      <div className="border rounded-md p-3" style={{ ...cardStyle, borderLeft: `3px solid ${COLORS.charcoal}` }}>
        <div className="flex items-center justify-between gap-2 flex-wrap mb-3">
          <p className="text-xs font-semibold uppercase tracking-wide" style={cSlate}>
            Acumulado {acumulado.anio} · {MESES[acumulado.desdeMes - 1].toLowerCase()} a {mesLabel(mes).split(" ")[0].toLowerCase()}
          </p>
          <Chip color={acumulado.pct >= 100 ? COLORS.rojo : acumulado.pct >= 85 ? COLORS.ambar : COLORS.verde}>
            {acumulado.pct.toFixed(0)}% del presupuesto
          </Chip>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-3 gap-3 mb-3">
          <Stat label="Presupuesto acumulado" value={money(acumulado.presupuesto)} icon={<Wallet size={14} />}
            color={COLORS.charcoal} sub={`${acumulado.meses} mes(es)`} />
          <Stat label="Gastado acumulado" value={money(acumulado.gastado)} icon={<DollarSign size={14} />}
            color={COLORS.orange} sub="Consumo de bodega" />
          <Stat label="Disponible" value={money(acumulado.disponible)} icon={<TrendingUp size={14} />}
            color={acumulado.disponible >= 0 ? COLORS.verde : COLORS.rojo} sub="Del período completo" />
        </div>

        <ResponsiveContainer width="100%" height={150}>
          <LineChart data={acumulado.serie} margin={{ top: 5, right: 8, left: -18, bottom: 0 }}>
            <CartesianGrid stroke={COLORS.line} vertical={false} />
            <XAxis dataKey="mes" tick={{ fontSize: 10, fill: COLORS.slate }} axisLine={false} tickLine={false} />
            <YAxis tick={{ fontSize: 10, fill: COLORS.slate }} axisLine={false} tickLine={false} />
            <Tooltip formatter={(v) => [money(v), "Acumulado"]} />
            <Line type="monotone" dataKey="acumulado" stroke={COLORS.orange} strokeWidth={2.5}
              dot={{ r: 3, fill: COLORS.orange }} isAnimationActive={false} />
          </LineChart>
        </ResponsiveContainer>
        {acumulado.servicios > 0 && (
          <p className="text-[10px] mt-1" style={cSlate}>
            Además, {money(acumulado.servicios)} en servicios externos acumulados en el período (fuera del presupuesto de materiales).
          </p>
        )}
      </div>

      <div className="border rounded-md p-3" style={cardStyle}>
        <p className="text-xs font-semibold uppercase tracking-wide mb-3" style={cSlate}>Control por sede · {mesLabel(mes)}</p>
        <div className="space-y-3">
          {g.porSede.map((p) => {
            const est = ESTADO_PRESUPUESTO[p.estado];
            return (
              <div key={p.sedeId}>
                <button onClick={() => setDetalle(detalle === p.sedeId ? null : p.sedeId)} className="w-full text-left">
                  <PresupuestoBar p={p} />
                </button>
                {detalle === p.sedeId && (
                  <div className="mt-2 pl-2 border-l-2 space-y-1" style={{ borderColor: est.color }}>
                    {actividadesDetalle.map((a) => {
                      const real = costoConsumos(a);
                      return (
                        <div key={a.id} className="flex items-center justify-between text-[11px] gap-2">
                          <span className="min-w-0 truncate" style={cChar}>{a.codigo} · {a.tarea || a.descripcion}</span>
                          <span className="flex items-center gap-1.5 shrink-0">
                            <span className="font-semibold" style={cOrange}>
                              {money(real)}
                            </span>
                            <BotonDetalle item={a} size={12} />
                          </span>
                        </div>
                      );
                    })}
                    {actividadesDetalle.length === 0 && <p className="text-[11px]" style={cSlate}>Sin gastos registrados este mes.</p>}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      </div>

      <div className="border rounded-md p-3" style={cardStyle}>
        <p className="text-xs font-semibold uppercase tracking-wide mb-2" style={cSlate}>Últimos 6 meses</p>
        <ResponsiveContainer width="100%" height={200}>
          <BarChart data={historico}>
            <CartesianGrid stroke={COLORS.line} vertical={false} />
            <XAxis dataKey="mes" tick={{ fontSize: 11, fill: COLORS.slate }} axisLine={false} tickLine={false} />
            <YAxis tick={{ fontSize: 11, fill: COLORS.slate }} axisLine={false} tickLine={false} />
            <Tooltip formatter={(v) => money(v)} />
            <Legend iconType="circle" wrapperStyle={{ fontSize: 11 }} />
            <Bar dataKey="gastado" name="Gastado" fill={COLORS.orange} radius={[4, 4, 0, 0]} />
            <Bar dataKey="presupuesto" name="Presupuesto" fill={`${COLORS.charcoal}30`} radius={[4, 4, 0, 0]} />
          </BarChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
}

/* ============================================================================
   15b. ADMIN · Servicios externos de especialidad (presupuesto manual)
   ========================================================================= */

const ESTADOS_SERVICIO = ["programada", "en_proceso", "completada"];

/* ============================================================================
   SERVICIOS EXTERNOS
   Ciclo: el admin crea la solicitud describiendo el trabajo y su presupuesto
   estimado (sin proveedor todavía, solo su clasificación) → el cliente aprueba,
   deja en espera o rechaza → una vez aprobado, el admin cierra el proveedor,
   el valor final y la fecha, con lo que pasa a programada.
   ========================================================================= */

/* Servicios: una sola tabla para el supervisor, que define, aprueba,
   programa y cierra cada servicio. Se filtra y ordena desde los encabezados
   y se seleccionan varios para la proforma (PDF), enviarlos a aprobación,
   aprobarlos o rechazarlos. */
/* Servicio rechazado: la orden de origen deja de esperarlo. Si estaba
   "En espera · servicio" vuelve a En proceso para que el técnico decida cómo
   seguir; si ya estaba cerrada (paliativa) solo queda anotado. */
function rechazoEnOrigen(d, servicios, autor) {
  const porOrigen = new Map(servicios.filter((s) => s.origenId).map((s) => [s.origenId, s]));
  if (!porOrigen.size) return d;
  return { ...d, solicitudes: (d.solicitudes || []).map((x) => {
    const srv = porOrigen.get(x.id);
    if (!srv || x.servicioId !== srv.id) return x;
    const linea = lineaRegistro(autor, `Servicio ${srv.codigo} rechazado${srv.motivoRechazo ? `: ${srv.motivoRechazo}` : ""}`, "servicio");
    if (x.estado === "espera" && x.motivoEspera === "servicio") {
      return { ...x, estado: "en_proceso", motivoEspera: "", observaciones: conRegistro(x.observaciones, [linea]) };
    }
    return { ...x, observaciones: conRegistro(x.observaciones, [linea]) };
  }) };
}

/* Migración al modelo nuevo: ningún servicio es ya una orden aparte.
   · Si nació de un correctivo, pasa a ser una línea de servicio de ese correctivo.
   · Si no tiene orden de origen, se crea una orden SOL con el servicio como línea.
   En los dos casos el SRV se quita, para que la actividad no quede duplicada. */
const candidatosMigracion = (d) => (d.servicios || [])
  .map((s) => ({ s, o: (d.solicitudes || []).find((x) => x.id === s.origenId) }));
const estadoLineaDesdeSrv = (s) => ({
  por_definir: Number(s.presupuesto) > 0 ? "por_proformar" : "por_valorar", por_aprobar: "en_proforma",
  aprobada: "aprobada", programada: "aprobada", en_proceso: "aprobada", espera: "aprobada", completada: "ejecutado", rechazada: "rechazada",
}[s.estado] || "por_valorar");
const lineaDesdeSrv = (s) => {
  const valor = s.presupuestoAprobado != null && !["por_definir", "por_aprobar", "rechazada"].includes(s.estado) ? Number(s.presupuestoAprobado) : Number(s.presupuesto) || 0;
  return {
    id: uid("lin"), tipo: TIPOS_SERVICIO.includes(s.tipoProveedor) ? s.tipoProveedor : "Especialidades",
    detalle: s.trabajo || s.detalle || s.descripcion || "Servicio", unidad: "servicio", cantidad: 1,
    costo: valor > 0 ? valor : null, estado: estadoLineaDesdeSrv(s), proveedor: s.proveedor || "", motivoRechazo: s.motivoRechazo || "",
    migradoDe: s.codigo, creadoEn: s.fechaReporte || s.createdAt || "",
  };
};
function migrarServiciosAOrden(d, autor) {
  const cand = candidatosMigracion(d);
  if (!cand.length) return d;
  let acc = { ...d };
  const porOrden = new Map();
  cand.filter((x) => x.o).forEach(({ s, o }) => porOrden.set(o.id, [...(porOrden.get(o.id) || []), { linea: lineaDesdeSrv(s), srv: s }]));
  acc.solicitudes = (acc.solicitudes || []).map((x) => {
    const m = porOrden.get(x.id);
    if (!m) return x;
    return {
      ...x, serviciosReq: [...lineasDe(x), ...m.map((y) => y.linea)], servicioId: "", servicioCodigo: "",
      observaciones: conRegistro(x.observaciones, m.map((y) => lineaRegistro(autor, `Servicio ${y.srv.codigo} integrado a esta orden como servicio`, "servicio"))),
    };
  });
  // Sin orden de origen: nace una orden SOL con el servicio dentro
  cand.filter((x) => !x.o).forEach(({ s }) => {
    const n = siguienteNumero(acc, "SOL");
    const estado = { completada: "completada", en_proceso: "en_proceso", programada: "programada", espera: "espera", aprobada: s.fecha ? "programada" : "pendiente" }[s.estado] || "pendiente";
    const nueva = {
      id: uid("sol"), codigo: codigoDe("SOL", n),
      sedeId: s.sedeId, faseId: s.faseId || "", activoId: s.activoId || "",
      descripcion: s.descripcion || s.trabajo || s.detalle || "Servicio", criticidad: s.criticidad || "",
      solicitanteId: s.solicitanteId || "", fecha: s.fechaReporte || s.createdAt || fmtDate(new Date()), hora: s.horaReporte || "",
      estado, tecnicoId: s.tecnicoId || "", fechaProgramada: s.fecha || "", fechaCompletada: s.fechaCompletada || "",
      observaciones: conRegistro(s.observaciones, [lineaRegistro(autor, `Orden creada al integrar el servicio ${s.codigo}`, "servicio")]),
      // En un servicio que fue solicitud, "foto" es la imagen del solicitante y "fotos" la evidencia
      foto: s.desdeSolicitud ? ((s.fotos || [])[0] || "") : (s.foto || ""), fotos: s.fotos || [],
      fotoSolicitante: s.desdeSolicitud ? (s.foto || "") : "", fotosSolicitante: s.desdeSolicitud && s.foto ? [s.foto] : [],
      resolucion: s.resolucion || "", adjuntos: s.adjuntos || [],
      materiales: [], materialesEstado: "", consumos: s.consumos || [], reprogramaciones: s.reprogramaciones || [], log: s.log || [],
      calificacion: s.calificacion || 0, comentarioCalif: s.comentarioCalif || "",
      serviciosReq: [lineaDesdeSrv(s)],
    };
    acc = { ...acc, solicitudes: [nueva, ...(acc.solicitudes || [])], solCounter: n + 1 };
  });
  marcarBorrado("servicios", cand.map(({ s }) => s.id));
  return { ...acc, servicios: [] };
}

/* Cambia líneas de servicio de sus órdenes. refs: { tipoOrden, ordenId, id } */
function aplicarLineas(d, refs, fn, nota, autor) {
  const ids = new Set(refs.map((x) => `${x.tipoOrden}:${x.ordenId}:${x.id}`));
  const actualizar = (o, tipoOrden) => (!lineasDe(o).some((l) => ids.has(`${tipoOrden}:${o.id}:${l.id}`)) ? o : {
    ...o,
    serviciosReq: lineasDe(o).map((l) => (ids.has(`${tipoOrden}:${o.id}:${l.id}`) ? fn(l) : l)),
    ...(nota ? { observaciones: conRegistro(o.observaciones, [lineaRegistro(autor, nota, "servicio")]) } : {}),
  });
  return { ...d, ordenes: (d.ordenes || []).map((o) => actualizar(o, "preventivo")), solicitudes: (d.solicitudes || []).map((o) => actualizar(o, "correctivo")) };
}
const todasLasLineas = (data) => [
  ...(data.ordenes || []).map((o) => ({ o, tipoOrden: "preventivo" })),
  ...(data.solicitudes || []).map((o) => ({ o, tipoOrden: "correctivo" })),
].flatMap(({ o, tipoOrden }) => lineasDe(o).map((l) => ({ o, l, tipoOrden, ref: { tipoOrden, ordenId: o.id, id: l.id }, key: `${tipoOrden}:${o.id}:${l.id}`, sedeId: o.sedeId })));

/* Proforma de servicios agrupada por sede: una sección por sede con su
   tabla y total, y luego el detalle de cada orden de la que nacen. */
function construirProformaSedesHTML(items, data) {
  const esc = (v) => String(v ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const emitido = `${fmtDate(new Date())} ${fmtHora(new Date())}`;
  const porSede = new Map();
  items.forEach((it) => porSede.set(it.sedeId, [...(porSede.get(it.sedeId) || []), it]));
  const sedes = [...porSede.keys()].sort((a, b) => sedeNombre(data.sedes, a).localeCompare(sedeNombre(data.sedes, b), "es"));
  const cabecera = (t, sub) => `<div class="hdr"><div><h1>${esc(t)}</h1><p class="sub">${esc(sub)}</p></div>
    <div class="marca"><img src="${LOGO_REPORTE}" alt="Innova Schools"><br><b>IndustriaMe</b>Gestión de mantenimiento<br>${esc(emitido)}</div></div>`;
  const totalDe = (xs) => xs.reduce((a, x) => a + totalLinea(x.l), 0);
  const secciones = sedes.map((sid) => {
    const xs = porSede.get(sid);
    const filas = xs.map((x, i) => `<tr><td class="c">${i + 1}</td><td><b>${esc(x.o.codigo)}</b><br><span class="mut">${esc(ubicacionTexto(data.sedes, x.o))}</span></td>
      <td><b>${esc(x.l.tipo)}</b><br>${esc(x.l.detalle)}${x.l.proveedor ? `<br><span class="mut">Proveedor: ${esc(x.l.proveedor)}</span>` : ""}</td>
      <td class="c">${esc(x.l.cantidad)} ${esc(x.l.unidad)}</td><td class="v">${esc(money(x.l.costo || 0))}</td><td class="v">${esc(money(totalLinea(x.l)))}</td></tr>`).join("");
    const ordenes = [...new Map(xs.map((x) => [x.key.split(":").slice(0, 2).join(":"), x])).values()];
    const detalle = ordenes.map((x) => {
      const fotos = listaFotos({ ...x.o, tipo: x.tipoOrden });
      const suyas = xs.filter((y) => y.o.id === x.o.id);
      return `<div class="pagina">${cabecera("Detalle de la orden", `${x.o.codigo} · ${sedeNombre(data.sedes, sid)}`)}
        <h2>${esc(x.o.descripcion || x.o.tarea || "")}</h2>
        <div class="datos"><div><span>Ubicación</span><b>${esc(ubicacionTexto(data.sedes, x.o))}</b></div>
          <div><span>Criticidad</span><b>${esc(x.o.criticidad || "—")}</b></div>
          <div><span>Fecha programada</span><b>${esc(x.o.fechaProgramada || "—")}</b></div>
          <div><span>Servicios en esta proforma</span><b>${suyas.length}</b></div></div>
        <h3>Servicios requeridos</h3>
        <table><tbody>${suyas.map((y) => `<tr><td><b>${esc(y.l.tipo)}</b> · ${esc(y.l.detalle)}</td><td class="c">${esc(y.l.cantidad)} ${esc(y.l.unidad)}</td><td class="v">${esc(money(totalLinea(y.l)))}</td></tr>`).join("")}</tbody></table>
        ${fotos.length ? `<h3>Registro fotográfico (${fotos.length})</h3>${cuadriculaFotos(fotos)}` : ""}
      </div>`;
    }).join("");
    return `<div class="pagina">${cabecera("Proforma de servicios", `${sedeNombre(data.sedes, sid)} · ${xs.length} servicio(s) · emitida el ${fmtDMY(fmtDate(new Date()))}`)}
      <table><thead><tr><th>#</th><th>Orden / ubicación</th><th>Servicio</th><th style="text-align:center">Cantidad</th><th style="text-align:right">Costo unit.</th><th style="text-align:right">Total (USD)</th></tr></thead>
      <tbody>${filas}<tr class="tot"><td colspan="5">Total ${esc(sedeNombre(data.sedes, sid))}</td><td class="v">${esc(money(totalDe(xs)))}</td></tr></tbody></table>
      <div class="pie"><span>Documento generado desde IndustriaMe</span><span>Valores sujetos a aprobación</span></div></div>${detalle}`;
  }).join("");
  const resumen = sedes.length > 1 ? `<div class="pagina">${cabecera("Resumen por sede", `${items.length} servicio(s)`)}
    <table><thead><tr><th>Sede</th><th style="text-align:center">Servicios</th><th style="text-align:right">Total (USD)</th></tr></thead><tbody>
    ${sedes.map((sid) => `<tr><td>${esc(sedeNombre(data.sedes, sid))}</td><td class="c">${porSede.get(sid).length}</td><td class="v">${esc(money(totalDe(porSede.get(sid))))}</td></tr>`).join("")}
    <tr class="tot"><td colspan="2">Total general</td><td class="v">${esc(money(totalDe(items)))}</td></tr></tbody></table></div>` : "";
  return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><title>Proforma de servicios</title>
<style>
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:'Helvetica Neue',Arial,sans-serif;color:#35383C;font-size:9pt;line-height:1.4}
.pagina{padding:6px}
.hdr{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #35383C;padding-bottom:8px;margin-bottom:12px}
.hdr h1{font-size:15pt;text-transform:uppercase;letter-spacing:.02em}
.hdr .sub{font-size:9pt;color:#787D85;margin-top:2px}
.marca{text-align:right;font-size:7.5pt;color:#787D85}
.marca b{display:block;font-size:11pt;color:#ED5B23;letter-spacing:.06em}
.marca img{max-height:34px;margin-bottom:3px}
.datos{display:grid;grid-template-columns:1fr 1fr;gap:6px 14px;margin-bottom:10px}
.datos span{display:block;font-size:6.8pt;text-transform:uppercase;letter-spacing:.05em;color:#8D939B}
h2{font-size:11pt;border-left:3px solid #ED5B23;padding:3px 8px;background:#FAF8F4;margin:8px 0 8px}
h3{font-size:7pt;text-transform:uppercase;letter-spacing:.05em;color:#8D939B;margin:10px 0 3px}
table{width:100%;border-collapse:collapse;margin-top:6px}
th,td{padding:5px 7px;border:1px solid #E3E0D8;vertical-align:top}
thead th{background:#35383C;color:#fff;font-size:7pt;text-transform:uppercase;text-align:left}
td.v{text-align:right;font-weight:700;width:90px;white-space:nowrap}
td.c{text-align:center;width:70px}
.mut{color:#8D939B;font-size:7.5pt}
tr.tot td{background:#FDEEE7;color:#ED5B23;font-size:10pt;font-weight:700}
${FOTOS_CSS}
.pie{margin-top:14px;padding-top:5px;border-top:1px solid #D8D4CB;font-size:6.8pt;color:#8D939B;display:flex;justify-content:space-between}
</style></head><body>${secciones}${resumen}</body></html>`;
}

/* Fila editable de un servicio: detalle, cantidad, unidad, valor y proveedor,
   como en Pendientes de compra. */
function FilaServicioEditable({ r, onGuardar, onCancelar, textoBoton, conTarifario, colSpan }) {
  const l = r.l;
  const [f, setF] = useState({ tipo: l.tipo, detalle: l.detalle, cantidad: String(l.cantidad), unidad: l.unidad, costo: l.costo ?? "", proveedor: l.proveedor || "" });
  const [alTarifario, setAlTarifario] = useState(false);
  const costo = f.costo === "" ? null : Number(f.costo);
  const caja = "border rounded px-1.5 py-1 text-[11px] bg-white";
  return (
    <tr style={{ borderTop: `1px solid ${COLORS.line}`, background: `${COLORS.orange}08` }}>
      <td colSpan={colSpan} className="px-2 py-2">
        <div className="flex items-center gap-1.5 flex-wrap">
          <b className="text-[11px]" style={cChar}>{r.o.codigo}</b>
          <span className="text-[10px]" style={cSlate}>{sedeNombre(r.dataSedes, r.o.sedeId)}</span>
          <select value={f.tipo} onChange={(e) => setF({ ...f, tipo: e.target.value })} className={caja} style={inputStyle}>
            {TIPOS_SERVICIO.map((t) => <option key={t}>{t}</option>)}
          </select>
          <input value={f.detalle} onChange={(e) => setF({ ...f, detalle: e.target.value })} className={`${caja} flex-1 min-w-48`} style={inputStyle} placeholder="Detalle" />
          <input type="number" min="1" step="any" value={f.cantidad} onChange={(e) => setF({ ...f, cantidad: e.target.value })} className={`${caja} w-16 text-right`} style={inputStyle} title="Cantidad" />
          <input value={f.unidad} onChange={(e) => setF({ ...f, unidad: e.target.value })} className={`${caja} w-20`} style={inputStyle} title="Unidad" />
          <label className="flex items-center gap-1 text-[10px]" style={cSlate}>$ unit.
            <input type="number" min="0" step="0.01" value={f.costo} onChange={(e) => setF({ ...f, costo: e.target.value })} className={`${caja} w-20 text-right`} style={inputStyle} />
          </label>
          <input value={f.proveedor} onChange={(e) => setF({ ...f, proveedor: e.target.value })} className={`${caja} w-32`} style={inputStyle} placeholder="Proveedor (opcional)" />
          <b className="text-[11px] whitespace-nowrap" style={cOrange}>{costo ? money(costo * (Number(f.cantidad) || 1)) : "—"}</b>
          {conTarifario && !l.tarifarioId && (
            <label className="flex items-center gap-1 text-[10px]" style={cSlate}><input type="checkbox" checked={alTarifario} onChange={(e) => setAlTarifario(e.target.checked)} /> Al tarifario</label>
          )}
          <button type="button" disabled={!f.detalle.trim() || (textoBoton === "Valorar" && !(costo > 0))}
            onClick={() => onGuardar({ ...l, tipo: f.tipo, detalle: f.detalle.trim(), cantidad: Number(f.cantidad) || 1, unidad: f.unidad.trim() || "servicio", costo, proveedor: f.proveedor.trim(),
              estado: ["por_valorar", "por_proformar"].includes(l.estado) ? (costo > 0 ? "por_proformar" : "por_valorar") : l.estado }, alTarifario)}
            className="text-[11px] font-semibold px-2.5 py-1 rounded-md text-white disabled:opacity-40" style={{ background: COLORS.orange }}>{textoBoton}</button>
          {onCancelar && <button type="button" onClick={onCancelar} className="text-[11px] font-semibold" style={cSlate}>Cancelar</button>}
        </div>
      </td>
    </tr>
  );
}

/* Servicios: módulo del supervisor, al estilo de Bodega y con la misma forma de tabla que Actividades.
   · Por valorar: servicios agregados a una orden sin precio (como Pendientes de compra).
   · Proformas: lo valorado, con su proforma por sede y su aprobación. Ejecutado lo marca la orden al completarse.
   · Tarifario: servicios conocidos con su unidad y costo de referencia (sin stock). */
/* Fecha de la orden con la que el servicio cuenta en el mes de costos (la misma que usa el Dashboard) */
const fechaServicio = (o) => (o.fechaCompletada ? { f: o.fechaCompletada, de: "cierre" }
  : o.fechaProgramada ? { f: o.fechaProgramada, de: "programada" }
  : { f: o.fecha || "", de: "reporte" });

function VistaServicios({ data, persist, user }) {
  const acciones = useAcciones(data, persist, user);
  const [sub, setSub] = useState("valorar");
  const [sedesSel, setSedesSel] = useState([]);
  const [estSel, setEstSel] = useState([]);
  const [f, setF] = useState({ orden: [], sede: [], tipo: [], texto: "", estado: [] });
  const setFiltro = (p) => setF((x) => ({ ...x, ...p }));
  const [orden, setOrden] = useState({ col: "sede", asc: true });
  const [sel, setSel] = useState([]);
  const [editando, setEditando] = useState(null);
  const [abrir, setAbrir] = useState(null);
  const [rechazo, setRechazo] = useState(null);
  const [progPdf, setProgPdf] = useState("");
  const [confirmaMigrar, setConfirmaMigrar] = useState(false);
  const [nuevoTar, setNuevoTar] = useState({ tipo: TIPOS_SERVICIO[0], desc: "", unidad: "servicio", costo: "" });
  const autor = user?.nombre;
  const todas = todasLasLineas(data).map((r) => ({ ...r, est: estadoLinea(r.o, r.l), total: totalLinea(r.l), dataSedes: data.sedes }));
  const nValorar = todas.filter((r) => r.est === "por_valorar").length;
  const nProforma = todas.filter((r) => ["por_proformar", "en_proforma"].includes(r.est)).length;
  const delTab = todas.filter((r) => (sub === "valorar" ? r.est === "por_valorar" : r.est !== "por_valorar"));
  const alternar = (lista, setLista, id) => setLista(lista.includes(id) ? lista.filter((x) => x !== id) : [...lista, id]);
  const pasaSedes = (r) => !sedesSel.length || sedesSel.includes(r.sedeId);
  const pasaEst = (r) => !estSel.length || estSel.includes(r.est);
  const resumen = (xs) => ({ n: xs.length, valor: xs.reduce((a, r) => a + r.total, 0) });

  // Filtros de encabezado (como en Actividades)
  const valorCol = { orden: (r) => r.o.codigo || "—", sede: (r) => r.sedeId, tipo: (r) => r.l.tipo, estado: (r) => r.est };
  const etiquetaCol = { sede: (k) => sedeNombre(data.sedes, k), estado: (k) => ESTADOS[k]?.label || k };
  const base = delTab.filter(pasaSedes).filter(pasaEst);
  const opcionesDe = (col) => {
    const cuenta = new Map();
    base.forEach((r) => { const k = valorCol[col](r); cuenta.set(k, (cuenta.get(k) || 0) + 1); });
    return [...cuenta].map(([k, n]) => ({ k, n, label: etiquetaCol[col] ? etiquetaCol[col](k) : String(k) }))
      .sort((a, b) => a.label.localeCompare(b.label, "es", { numeric: true }));
  };
  const txt = f.texto.trim().toLowerCase();
  const claves = {
    orden: (r) => r.o.codigo || "", fecha: (r) => fechaServicio(r.o).f || "9999", sede: (r) => sedeNombre(data.sedes, r.sedeId), tipo: (r) => r.l.tipo, titulo: (r) => r.l.detalle.toLowerCase(),
    cant: (r) => Number(r.l.cantidad) || 0, costo: (r) => Number(r.l.costo) || 0, total: (r) => r.total, estado: (r) => ORDEN_ESTADO_LINEA.indexOf(r.est),
  };
  const visibles = base
    .filter((r) => ["orden", "sede", "tipo", "estado"].every((c) => !f[c].length || f[c].includes(valorCol[c](r)))
      && (!txt || `${r.l.detalle} ${r.l.proveedor || ""} ${r.o.descripcion || r.o.tarea || ""}`.toLowerCase().includes(txt)))
    .sort((a, b) => {
      const k = claves[orden.col]; const va = k(a); const vb = k(b);
      const x = typeof va === "number" ? va - vb : String(va).localeCompare(String(vb), "es", { numeric: true });
      return orden.asc ? x : -x;
    });
  const totalVisible = visibles.reduce((a, r) => a + r.total, 0);

  const marcadas = todas.filter((r) => sel.includes(r.key));
  const enEstado = (xs, ...e) => xs.filter((r) => e.includes(r.est));
  const totalSel = marcadas.reduce((a, r) => a + r.total, 0);
  const cambiar = (refs, fn, nota) => persist((d) => aplicarLineas(d, refs, fn, nota, autor));
  // Cambia campos de una línea: el valor la pasa de "por valorar" a "valorado" y viceversa
  const guardarCampos = (r, p, nota) => {
    const nueva = { ...r.l, ...p };
    const estado = ["por_valorar", "por_proformar"].includes(r.l.estado) ? (Number(nueva.costo) > 0 ? "por_proformar" : "por_valorar") : r.l.estado;
    cambiar([r.ref], () => ({ ...nueva, estado }), nota || (r.l.estado === "por_valorar" && estado === "por_proformar" ? `Servicio ${nueva.tipo} valorado en ${money(totalLinea(nueva))}` : `Servicio ${nueva.tipo} actualizado`));
  };
  const guardarLinea = (r, nueva, alTarifario) => {
    guardarCampos(r, nueva);
    if (alTarifario && Number(nueva.costo) > 0) persist((d) => ({ ...d, catalogoServicios: [...(d.catalogoServicios || []), { id: uid("tar"), tipo: nueva.tipo, desc: nueva.detalle, unidad: nueva.unidad, costo: Number(nueva.costo) }] }));
    setEditando(null);
  };
  const descargar = (blob, nombre) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = nombre;
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };
  const proforma = async () => {
    const xs = marcadas.filter((r) => r.total > 0);
    if (!xs.length) return;
    setProgPdf("Preparando…");
    try {
      descargar(await generarPDF(construirProformaSedesHTML(xs, data), { onProgreso: setProgPdf }), `proforma-servicios-${fmtDate(new Date())}.pdf`);
      const listas = enEstado(xs, "por_proformar");
      if (listas.length) cambiar(listas.map((r) => r.ref), (l) => ({ ...l, estado: "en_proforma", proformaEn: fmtDate(new Date()) }), "Servicio enviado en proforma");
    } catch (e) { console.error("[proforma]", e); } finally { setProgPdf(""); }
  };
  const decidibles = enEstado(marcadas, "por_proformar", "en_proforma");
  const aprobar = () => { cambiar(decidibles.map((r) => r.ref), (l) => ({ ...l, estado: "aprobada", decididoEn: fmtDate(new Date()) }), "Servicio aprobado"); setSel([]); };
  const rechazar = () => {
    const motivo = (rechazo || "").trim();
    cambiar(decidibles.map((r) => r.ref), (l) => ({ ...l, estado: "rechazada", motivoRechazo: motivo, decididoEn: fmtDate(new Date()) }), `Servicio rechazado: ${motivo}. La orden sigue abierta para replantearlo`);
    setSel([]); setRechazo(null);
  };
  const replantear = () => { cambiar(enEstado(marcadas, "rechazada").map((r) => r.ref), (l) => ({ ...l, estado: l.costo > 0 ? "por_proformar" : "por_valorar", motivoRechazo: "" }), "Servicio replanteado"); setSel([]); };
  const btn = "text-[11px] font-semibold px-2.5 py-1.5 rounded-md text-white disabled:opacity-40";
  const candidatos = candidatosMigracion(data);
  const tarifario = data.catalogoServicios || [];
  const setTar = (id, p) => persist((d) => ({ ...d, catalogoServicios: (d.catalogoServicios || []).map((c) => (c.id === id ? { ...c, ...p } : c)) }));
  const th = "px-2 py-2 text-[10px] font-semibold uppercase tracking-wide text-left whitespace-nowrap";
  const caja = "border rounded px-1.5 py-1 text-[11px] bg-white";
  const accion = (texto, color, onClick) => <button type="button" onClick={onClick} className="text-[11px] font-semibold whitespace-nowrap" style={{ color }}>{texto}</button>;
  const cab = (col, label, filtro, extra = "") => (
    <th className={`${th} ${extra}`} style={cSlate}>
      <span className="inline-flex items-center gap-1">
        <button type="button" onClick={() => setOrden((o) => ({ col, asc: o.col === col ? !o.asc : true }))} className="uppercase" style={orden.col === col ? cChar : cSlate}>
          {label}{orden.col === col ? (orden.asc ? " ▲" : " ▼") : ""}
        </button>
        {filtro}
      </span>
    </th>
  );
  const filtroLista = (col, titulo) => <FiltroColumna titulo={titulo} opciones={opcionesDe(col)} valor={f[col]} onChange={(v) => setFiltro({ [col]: v })} />;
  const tarjeta = ({ clave, activa, color, titulo, n, valor, onClick }) => (
    <button key={clave} type="button" onClick={onClick} aria-pressed={activa} className="text-left rounded-md px-2 py-1 border"
      style={{ background: activa ? `${color}14` : "white", borderColor: activa ? color : COLORS.line, borderLeft: `3px solid ${color}` }}>
      <p className="text-[9px] font-semibold uppercase tracking-wide whitespace-nowrap" style={{ color: activa ? color : COLORS.slate }}>{titulo}</p>
      <p className="text-xs font-bold whitespace-nowrap" style={cChar}>{money(valor)}<span className="ml-1 text-[9px] font-normal" style={cSlate}>· {n}</span></p>
    </button>
  );
  const grupoCls = "flex gap-1.5 flex-wrap items-stretch w-full sm:w-auto pb-2 sm:pb-0 sm:pr-3 sm:mr-3 border-b sm:border-b-0 sm:border-r";
  const op = (id, label, n) => (
    <button key={id} type="button" onClick={() => { setSub(id); setSel([]); setEditando(null); setEstSel([]); setF({ orden: [], sede: [], tipo: [], texto: "", estado: [] }); }} className="px-3 py-1.5 rounded-md text-xs font-semibold flex items-center gap-1.5"
      style={{ background: sub === id ? COLORS.charcoal : "white", color: sub === id ? "white" : COLORS.slate, border: `1px solid ${sub === id ? COLORS.charcoal : COLORS.line}` }}>
      {label}{n > 0 && <span className="min-w-4 h-4 px-1 rounded-full text-[9px] font-bold text-white flex items-center justify-center" style={{ background: COLORS.orange }}>{n}</span>}
    </button>
  );
  const ordenAbierta = abrir && (abrir.tipo === "preventivo" ? data.ordenes : data.solicitudes).find((x) => x.id === abrir.id);
  const conChk = sub === "proformas";
  const nCols = conChk ? 11 : 10;
  const inputCelda = "border rounded px-1.5 py-0.5 text-[11px] bg-white text-right";
  return (
    <div className="mt-4 space-y-3">
      <p className="text-xs" style={cSlate}>
        Los servicios externos se piden dentro de cada orden. Aquí se valoran, se emite la proforma por sede y se aprueban; el tarifario guarda los servicios conocidos.
      </p>
      {candidatos.length > 0 && (
        <div className="rounded-md p-2.5 border text-xs space-y-1.5" style={{ borderColor: COLORS.ambar, background: `${COLORS.ambar}12`, color: COLORS.charcoal }}>
          <p><b>{candidatos.length} servicio(s) del modelo anterior</b> todavía son una orden aparte:</p>
          <ul className="list-disc pl-4">
            {candidatos.map(({ s, o }) => <li key={s.id}>{s.codigo} → {o ? `línea de servicio dentro de ${o.codigo}` : "orden nueva (SOL) con el servicio dentro"}</li>)}
          </ul>
          {confirmaMigrar ? (
            <div className="flex items-center gap-2 flex-wrap">
              <span>Se quitan los SRV y no se puede deshacer.</span>
              <button type="button" onClick={() => { persist((d) => migrarServiciosAOrden(d, autor)); setConfirmaMigrar(false); }} className={btn} style={{ background: COLORS.ambar }}>Sí, integrar</button>
              <button type="button" onClick={() => setConfirmaMigrar(false)} className="text-[11px] font-semibold" style={cSlate}>Cancelar</button>
            </div>
          ) : <button type="button" onClick={() => setConfirmaMigrar(true)} className={btn} style={{ background: COLORS.ambar }}>Integrar a sus órdenes</button>}
        </div>
      )}
      <div className="flex gap-1.5 flex-wrap">
        {op("valorar", "Por valorar", nValorar)}
        {op("proformas", "Proformas", nProforma)}
        {op("tarifario", "Tarifario", 0)}
      </div>

      {sub !== "tarifario" && (
        <>
          {/* Tarjetas: sede | estado (en Proformas) */}
          <div className="flex flex-wrap gap-y-2 items-stretch">
            <div className={sub === "proformas" ? grupoCls : "flex gap-1.5 flex-wrap items-stretch"} style={bLine}>
              {data.sedes.map((s) => {
                const r = resumen(delTab.filter((x) => x.sedeId === s.id).filter(pasaEst));
                return tarjeta({ clave: s.id, activa: sedesSel.includes(s.id), color: sedeColor(data.sedes, s.id), titulo: s.nombre, n: r.n, valor: r.valor, onClick: () => alternar(sedesSel, setSedesSel, s.id) });
              })}
            </div>
            {sub === "proformas" && (
              <div className="flex gap-1.5 flex-wrap items-stretch">
                {["por_proformar", "en_proforma", "aprobada", "rechazada", "ejecutado"].map((e) => {
                  const r = resumen(delTab.filter((x) => x.est === e).filter(pasaSedes));
                  return tarjeta({ clave: e, activa: estSel.includes(e), color: ESTADOS[e].color, titulo: ESTADOS[e].label, n: r.n, valor: r.valor, onClick: () => alternar(estSel, setEstSel, e) });
                })}
              </div>
            )}
          </div>

          {sub === "proformas" && (
            <>
              <div className="flex items-center gap-1.5 flex-wrap rounded-md p-2" style={{ background: COLORS.cream }}>
                <span className="text-xs mr-auto" style={cChar}>
                  {marcadas.length ? <>{marcadas.length} marcado(s) · <b style={cOrange}>{money(totalSel)}</b></> : "Marca los servicios para la proforma (sale una sección por sede), aprobar o rechazar."}
                </span>
                <button disabled={!marcadas.some((r) => r.total > 0) || !!progPdf} onClick={proforma} className={btn} style={{ background: COLORS.charcoal }}>{progPdf || "Proforma PDF"}</button>
                <button disabled={!decidibles.length} onClick={aprobar} className={btn} style={{ background: COLORS.verde }}>Aprobar{decidibles.length ? ` (${decidibles.length})` : ""}</button>
                <button disabled={!decidibles.length} onClick={() => setRechazo("")} className={btn} style={{ background: COLORS.rojo }}>Rechazar{decidibles.length ? ` (${decidibles.length})` : ""}</button>
                <button disabled={!enEstado(marcadas, "rechazada").length} onClick={replantear} className={btn} style={{ background: COLORS.orange }}>Replantear</button>
              </div>
              {rechazo !== null && (
                <div className="flex gap-1.5 items-center rounded-md p-2" style={{ background: `${COLORS.rojo}0D` }}>
                  <input autoFocus value={rechazo} onChange={(e) => setRechazo(e.target.value)} placeholder="Motivo del rechazo" className="flex-1 min-w-0 border rounded-md px-2 py-1.5 text-xs bg-white" style={inputStyle} />
                  <button onClick={() => setRechazo(null)} className="text-[11px] font-semibold px-2" style={cSlate}>Cancelar</button>
                  <button disabled={!rechazo.trim()} onClick={rechazar} className={btn} style={{ background: COLORS.rojo }}>Confirmar rechazo</button>
                </div>
              )}
            </>
          )}

          <div className="overflow-x-auto border rounded-md bg-white" style={bLine}>
            <table className="w-full text-xs text-left" style={{ minWidth: conChk ? 1120 : 1040 }}>
              <thead>
                <tr style={{ background: COLORS.cream }}>
                  {conChk && (
                    <th className={th}><input type="checkbox" title="Marcar lo filtrado" checked={visibles.length > 0 && visibles.every((r) => sel.includes(r.key))}
                      onChange={() => setSel((x) => (visibles.every((r) => x.includes(r.key)) ? x.filter((k) => !visibles.some((r) => r.key === k)) : [...new Set([...x, ...visibles.map((r) => r.key)])]))} /></th>
                  )}
                  {cab("orden", "Orden", filtroLista("orden", "Orden"))}
                  {cab("fecha", "Fecha")}
                  {cab("sede", "Sede", filtroLista("sede", "Sede"))}
                  {cab("tipo", "Tipo", filtroLista("tipo", "Tipo de servicio"))}
                  {cab("titulo", "Detalle", <FiltroColumna tipo="texto" titulo="Detalle" valor={f.texto} onChange={(v) => setFiltro({ texto: v })} />)}
                  {cab("cant", "Cantidad")}
                  {cab("costo", "Costo unit.", null, "text-right")}
                  {cab("total", "Total", null, "text-right")}
                  {cab("estado", "Estado", filtroLista("estado", "Estado"))}
                  <th className={th} />
                </tr>
              </thead>
              <tbody>
                {visibles.length === 0 && <tr><td colSpan={nCols} className="px-2 py-4 text-center" style={cSlate}>{sub === "valorar" ? "No hay servicios por valorar." : "Nada coincide con las tarjetas y los filtros."}</td></tr>}
                {visibles.map((r) => (editando === r.key ? (
                  <FilaServicioEditable key={r.key} r={r} colSpan={nCols} textoBoton="Guardar" conTarifario onGuardar={(n, t) => guardarLinea(r, n, t)} onCancelar={() => setEditando(null)} />
                ) : (
                  <tr key={r.key} style={{ borderTop: `1px solid ${COLORS.line}`, background: sel.includes(r.key) ? `${COLORS.orange}0D` : "white" }}>
                    {conChk && <td className="px-2 py-1.5"><input type="checkbox" checked={sel.includes(r.key)} onChange={() => alternar(sel, setSel, r.key)} /></td>}
                    <td className="px-2 py-1.5 font-bold whitespace-nowrap" style={cChar}>{r.o.codigo}</td>
                    <td className="px-2 py-1.5 whitespace-nowrap" style={cChar} title="Fecha con la que cuenta en el mes de costos: la de cierre, o la programada, o la del reporte">
                      {fechaServicio(r.o).f ? fmtDMY(fechaServicio(r.o).f) : "—"}
                      <span className="block text-[10px]" style={cSlate}>{fechaServicio(r.o).de}</span>
                    </td>
                    <td className="px-2 py-1.5" style={cChar}>{sedeNombre(data.sedes, r.sedeId)}<span className="block text-[10px]" style={cSlate}>{ubicacionTexto(data.sedes, r.o).split(" · ").slice(0, -1).join(" · ")}</span></td>
                    <td className="px-2 py-1.5"><b className="text-[10px] uppercase" style={{ color: TIPO_SERVICIO_COLOR }}>{r.l.tipo}</b></td>
                    <td className="px-2 py-1.5" style={{ ...cChar, maxWidth: 320 }}>
                      {r.l.detalle}
                      <span className="block text-[10px] line-clamp-1" style={cSlate}>{r.o.descripcion || r.o.tarea || ""}</span>
                      {r.l.proveedor && <span className="block text-[10px]" style={cSlate}>Proveedor: {r.l.proveedor}</span>}
                      {r.est === "rechazada" && r.l.motivoRechazo && <span className="block text-[10px]" style={{ color: COLORS.rojo }}>Rechazo: {r.l.motivoRechazo}</span>}
                    </td>
                    <td className="px-2 py-1.5 whitespace-nowrap" style={cChar}>
                      {ESTADOS_LINEA_EDITABLES.includes(r.est)
                        ? <><input key={`c${r.key}${r.l.cantidad}`} type="number" min="1" step="any" defaultValue={r.l.cantidad} aria-label="Cantidad" className={`${inputCelda} w-16`} style={inputStyle}
                            onBlur={(e) => { const v = Number(e.target.value) || 1; if (v !== Number(r.l.cantidad)) guardarCampos(r, { cantidad: v }); }} /> <span className="text-[10px]" style={cSlate}>{r.l.unidad}</span></>
                        : `${r.l.cantidad} ${r.l.unidad}`}
                    </td>
                    <td className="px-2 py-1.5 text-right whitespace-nowrap">
                      {ESTADOS_LINEA_EDITABLES.includes(r.est)
                        ? <input key={`v${r.key}${r.l.costo}`} type="number" min="0" step="0.01" defaultValue={r.l.costo ?? ""} placeholder="$" aria-label="Costo unitario" className={`${inputCelda} w-20`} style={inputStyle}
                            onBlur={(e) => { const v = e.target.value === "" ? null : Number(e.target.value); if (v !== (r.l.costo ?? null)) guardarCampos(r, { costo: v }); }} />
                        : <span style={cChar}>{money(r.l.costo || 0)}</span>}
                    </td>
                    <td className="px-2 py-1.5 text-right font-bold whitespace-nowrap" style={cOrange}>{r.total > 0 ? money(r.total) : "—"}</td>
                    <td className="px-2 py-1.5"><Chip color={(ESTADOS[r.est] || ESTADOS.por_valorar).color}>{(ESTADOS[r.est] || ESTADOS.por_valorar).label}</Chip></td>
                    <td className="px-2 py-1.5 text-right whitespace-nowrap">
                      <div className="flex items-center gap-2 justify-end">
                        {ESTADOS_LINEA_EDITABLES.includes(r.est) && accion("Editar", COLORS.slate, () => setEditando(r.key))}
                        {accion("Abrir orden", COLORS.charcoal, () => setAbrir({ id: r.o.id, tipo: r.tipoOrden }))}
                      </div>
                    </td>
                  </tr>
                )))}
              </tbody>
              {visibles.length > 0 && (
                <tfoot>
                  <tr style={{ borderTop: `2px solid ${COLORS.line}`, background: COLORS.cream }}>
                    <td colSpan={conChk ? 8 : 7} className="px-2 py-1.5 text-[11px] font-semibold" style={cChar}>{visibles.length} servicio(s)</td>
                    <td className="px-2 py-1.5 text-right font-bold whitespace-nowrap" style={cOrange}>{money(totalVisible)}</td>
                    <td colSpan={2} />
                  </tr>
                </tfoot>
              )}
            </table>
          </div>
        </>
      )}

      {sub === "tarifario" && (
        <div className="space-y-2">
          <div className="border rounded-md bg-white p-2 flex items-center gap-1.5 flex-wrap" style={bLine}>
            <select value={nuevoTar.tipo} onChange={(e) => setNuevoTar({ ...nuevoTar, tipo: e.target.value })} className={caja} style={inputStyle}>{TIPOS_SERVICIO.map((t) => <option key={t}>{t}</option>)}</select>
            <input value={nuevoTar.desc} onChange={(e) => setNuevoTar({ ...nuevoTar, desc: e.target.value })} placeholder="Descripción del servicio" className={`${caja} flex-1 min-w-48`} style={inputStyle} />
            <input value={nuevoTar.unidad} onChange={(e) => setNuevoTar({ ...nuevoTar, unidad: e.target.value })} placeholder="Unidad" className={`${caja} w-24`} style={inputStyle} />
            <input type="number" min="0" step="0.01" value={nuevoTar.costo} onChange={(e) => setNuevoTar({ ...nuevoTar, costo: e.target.value })} placeholder="Costo" className={`${caja} w-24 text-right`} style={inputStyle} />
            <button type="button" disabled={!nuevoTar.desc.trim() || !(Number(nuevoTar.costo) > 0)} className={btn} style={{ background: COLORS.orange }}
              onClick={() => { persist((d) => ({ ...d, catalogoServicios: [...(d.catalogoServicios || []), { id: uid("tar"), tipo: nuevoTar.tipo, desc: nuevoTar.desc.trim(), unidad: nuevoTar.unidad.trim() || "servicio", costo: Number(nuevoTar.costo) }] })); setNuevoTar({ ...nuevoTar, desc: "", costo: "" }); }}>Agregar al tarifario</button>
          </div>
          <div className="overflow-x-auto border rounded-md bg-white" style={bLine}>
            <table className="w-full text-xs text-left" style={{ minWidth: 640 }}>
              <thead><tr style={{ background: COLORS.cream }}>
                <th className={th} style={cSlate}>Tipo</th><th className={th} style={cSlate}>Descripción</th><th className={th} style={cSlate}>Unidad</th><th className={`${th} text-right`} style={cSlate}>Costo</th><th className={th} />
              </tr></thead>
              <tbody>
                {tarifario.length === 0 && <tr><td colSpan={5} className="px-2 py-4 text-center" style={cSlate}>Sin servicios en el tarifario. Agrega uno arriba o guarda uno al editarlo.</td></tr>}
                {tarifario.map((c) => (
                  <tr key={c.id} style={{ borderTop: `1px solid ${COLORS.line}` }}>
                    <td className="px-2 py-1"><select value={c.tipo} onChange={(e) => setTar(c.id, { tipo: e.target.value })} className={caja} style={inputStyle}>{TIPOS_SERVICIO.map((t) => <option key={t}>{t}</option>)}</select></td>
                    <td className="px-2 py-1"><input defaultValue={c.desc} onBlur={(e) => e.target.value.trim() && setTar(c.id, { desc: e.target.value.trim() })} className={`${caja} w-full`} style={inputStyle} /></td>
                    <td className="px-2 py-1"><input defaultValue={c.unidad} onBlur={(e) => setTar(c.id, { unidad: e.target.value.trim() || "servicio" })} className={`${caja} w-24`} style={inputStyle} /></td>
                    <td className="px-2 py-1 text-right"><input type="number" min="0" step="0.01" defaultValue={c.costo} onBlur={(e) => setTar(c.id, { costo: Number(e.target.value) || 0 })} className={`${caja} w-24 text-right`} style={inputStyle} /></td>
                    <td className="px-2 py-1 text-right"><DeleteBtn onConfirm={() => persist((d) => ({ ...d, catalogoServicios: (d.catalogoServicios || []).filter((x) => x.id !== c.id) }))} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {ordenAbierta && (
        <Modal title={ordenAbierta.codigo} onClose={() => setAbrir(null)} wide>
          <TarjetaActividad item={{ ...ordenAbierta, tipo: abrir.tipo, ...(abrir.tipo === "correctivo" ? { tarea: ordenAbierta.descripcion } : {}) }}
            data={data} acciones={acciones} rol="admin" permitirReasignar abiertoInicial onCompletada={() => setAbrir(null)} />
        </Modal>
      )}
    </div>
  );
}

// Orden de los estados de preventivos y correctivos (para ordenar y filtrar la tabla de Actividades)
const ORDEN_ESTADO_ACT = ["pendiente", "programada", "en_proceso", "espera", "completada"];
/* Filtro de encabezado por rango de fechas: desde / hasta (ambos opcionales) */
const enRango = (f, desde, hasta) => (!desde || (f && f >= desde)) && (!hasta || (f && f <= hasta));

/* ============================================================================
   ACTIVIDADES · una sola tabla para preventivos, correctivos y servicios
   Arriba, tarjetas de selección múltiple (sede, tipo y rango de fechas) con
   su valor; abajo, la tabla con filtro en cada encabezado. El supervisor ve
   los valores y, al elegir la tarjeta Servicio, las acciones por lote
   (proforma, aprobar, rechazar). El técnico ve la misma tabla sin valores.
   ========================================================================= */
const TIPOS_ACTIVIDAD = [
  { id: "preventivo", label: "Preventivo" },
  { id: "correctivo", label: "Correctivo" },
];
const ESTADOS_FILTRO = [...ORDEN_ESTADO_ACT];
const ESTADOS_CERRADOS = ["completada", "rechazada"];

/* Planificar un correctivo sin programar: materiales antes de agendarlo.
   Lo disponible en la bodega de la sede queda por usar; lo que falta pasa a
   Pendientes de compra. La orden no cambia de estado ni de fecha. */
function ModalPlanificar({ data, acciones, solicitudId, supervisor, onClose }) {
  const sol = (data.solicitudes || []).find((x) => x.id === solicitudId);
  if (!sol) return null;
  const item = { ...sol, tipo: "correctivo", tarea: sol.descripcion };
  return (
    <Modal title={`Planificar ${sol.codigo}`} onClose={onClose} wide>
      <div className="space-y-3 text-left">
        <p className="text-xs" style={cChar}>{sol.descripcion}</p>
        <p className="text-[11px]" style={cSlate}>
          Lo que esta orden necesita antes de programarla. Es la misma zona de la orden abierta, y la orden no cambia de estado ni de fecha.
        </p>
        <Field label="Materiales">
          <MaterialesOrden item={item} data={data} acciones={acciones} supervisor={supervisor} />
        </Field>
        <Field label="Servicios externos">
          <ServiciosOrden item={item} data={data} acciones={acciones} supervisor={supervisor} />
        </Field>
        <button type="button" onClick={onClose} className="w-full py-2 rounded-md text-xs font-semibold border bg-white" style={{ borderColor: COLORS.line, color: COLORS.charcoal }}>Listo</button>
      </div>
    </Modal>
  );
}

/* Filtro de encabezado al estilo Excel: un embudo que abre una lista para
   marcar varios valores ("lista"), buscar texto ("texto") o elegir un día
   ("fecha"). Sin nada marcado no filtra. El panel es fijo para que la tabla
   no lo recorte. */
function FiltroColumna({ tipo = "lista", opciones = [], valor, onChange, titulo }) {
  const [abierto, setAbierto] = useState(false);
  const [pos, setPos] = useState({ top: 0, left: 0 });
  const [q, setQ] = useState("");
  const btn = useRef(null);
  const activo = tipo === "lista" ? valor.length > 0 : !!valor;
  useEffect(() => {
    if (!abierto) return undefined;
    const fuera = (e) => { if (!e.target.closest?.("[data-filtro-col]")) setAbierto(false); };
    const cerrar = () => setAbierto(false);
    document.addEventListener("mousedown", fuera);
    window.addEventListener("scroll", fuera, true);
    window.addEventListener("resize", cerrar);
    return () => {
      document.removeEventListener("mousedown", fuera);
      window.removeEventListener("scroll", fuera, true);
      window.removeEventListener("resize", cerrar);
    };
  }, [abierto]);
  const abrir = () => {
    if (!abierto && btn.current) {
      const r = btn.current.getBoundingClientRect();
      setPos({ top: r.bottom + 4, left: Math.max(8, Math.min(r.left, window.innerWidth - 248)) });
      setQ("");
    }
    setAbierto(!abierto);
  };
  const visibles = opciones.filter((o) => !q.trim() || o.label.toLowerCase().includes(q.trim().toLowerCase()));
  const alternarOpcion = (k) => onChange(valor.includes(k) ? valor.filter((x) => x !== k) : [...valor, k]);
  return (
    <span data-filtro-col className="inline-block">
      <button ref={btn} type="button" onClick={abrir} title={`Filtrar ${titulo}`} aria-label={`Filtrar ${titulo}`} aria-expanded={abierto}
        className="p-0.5 rounded" style={{ background: activo ? `${COLORS.orange}1A` : "transparent" }}>
        <Filter size={11} color={activo ? COLORS.orange : COLORS.slate} fill={activo ? COLORS.orange : "none"} />
      </button>
      {abierto && (
        <div data-filtro-col className="fixed z-50 rounded-md border bg-white shadow-lg p-2 normal-case tracking-normal font-normal text-left"
          style={{ top: pos.top, left: pos.left, width: 240, borderColor: COLORS.line }}>
          <p className="text-[10px] font-semibold uppercase mb-1.5" style={cSlate}>{titulo}</p>
          {tipo === "texto" && (
            <input autoFocus value={valor} onChange={(e) => onChange(e.target.value)} placeholder="Contiene…"
              className="w-full border rounded px-2 py-1 text-[11px] bg-white" style={inputStyle} />
          )}
          {tipo === "fecha" && (
            <input type="date" autoFocus value={valor} onChange={(e) => onChange(e.target.value)}
              className="w-full border rounded px-2 py-1 text-[11px] bg-white" style={inputStyle} />
          )}
          {tipo === "lista" && (
            <>
              {opciones.length > 8 && (
                <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar…"
                  className="w-full border rounded px-2 py-1 text-[11px] bg-white mb-1.5" style={inputStyle} />
              )}
              <div className="max-h-52 overflow-y-auto space-y-0.5">
                {visibles.length === 0 && <p className="text-[11px] py-1" style={cSlate}>Sin opciones.</p>}
                {visibles.map((o) => (
                  <label key={o.k} className="flex items-center gap-1.5 text-[11px] px-1 py-0.5 rounded cursor-pointer hover:bg-black/5" style={cChar}>
                    <input type="checkbox" checked={valor.includes(o.k)} onChange={() => alternarOpcion(o.k)} />
                    <span className="flex-1 min-w-0 truncate">{o.label}</span>
                    <span className="text-[10px]" style={cSlate}>{o.n}</span>
                  </label>
                ))}
              </div>
            </>
          )}
          <div className="flex justify-between mt-2">
            <button type="button" disabled={!activo} onClick={() => onChange(tipo === "lista" ? [] : "")}
              className="text-[11px] font-semibold disabled:opacity-40" style={cOrange}>Quitar filtro</button>
            <button type="button" onClick={() => setAbierto(false)} className="text-[11px] font-semibold" style={cSlate}>Cerrar</button>
          </div>
        </div>
      )}
    </span>
  );
}

/* ---- Indicadores de tiempo de una orden ----
   MTTA (tiempo de atención): desde que se creó la orden hasta que se inicia
   ("Iniciar orden"). Planificar, programar, pedir material o servicio y
   reprogramar no cuentan: son preparación, no atención. Si la orden no tiene
   inicio anotado (datos antiguos), se toma su primera anotación de trabajo
   realizado: avance, reparación paliativa, resolución o cierre.
   MTTR (tiempo de reparación): desde que se creó hasta que se finalizó, sea
   definitiva o paliativa. Las fechas viven en texto, así que se arman con
   fecha y hora; sin hora se toma el inicio del día. */
const aMs = (fecha, hora) => {
  if (!fecha) return null;
  const t = new Date(`${fecha}T${hora || "00:00"}:00`).getTime();
  return Number.isNaN(t) ? null : t;
};
const msDeRegistro = (f) => {
  const m = /^(\d{2})\/(\d{2})\/(\d{4}) (\d{2}:\d{2})$/.exec(f || "");
  return m ? aMs(`${m[3]}-${m[2]}-${m[1]}`, m[4]) : null;
};
// Anotaciones que prueban que ya se trabajó en la orden (la preparación no cuenta)
const ETIQUETAS_ATENCION = ["Inicio", "Avance", "Reparación paliativa", "Resolución", "Finalizada"];
function tiemposOrden(o, tipo) {
  const reg = leerRegistro(o.observaciones).filter((e) => !e.anterior && e.fecha);
  const registros = reg.map((e) => msDeRegistro(e.fecha)).filter((x) => x != null).sort((a, b) => a - b);
  const creacion = tipo === "preventivo" ? (registros[0] ?? aMs(o.createdAt)) : (aMs(o.fecha, o.hora) ?? registros[0] ?? null);
  const cierre = o.estado === "completada" ? aMs(o.fechaCompletada, o.horaCompletada) : null;
  const inicio = aMs(o.fechaInicio, o.horaInicio);
  const trabajo = [
    ...reg.filter((e) => ETIQUETAS_ATENCION.includes(e.etiqueta)).map((e) => msDeRegistro(e.fecha)),
    cierre,
  ];
  // El inicio de la orden manda; sin él, la primera anotación de trabajo
  const acciones = (inicio != null ? [inicio] : trabajo).filter((x) => x != null && creacion != null && x >= creacion);
  const primera = acciones.length ? Math.min(...acciones) : null;
  return {
    mtta: creacion != null && primera != null ? primera - creacion : null,
    atendidaEn: primera,
    mttr: creacion != null && cierre != null && cierre >= creacion ? cierre - creacion : null,
  };
}
function fmtTiempo(ms) {
  if (ms == null) return "—";
  const min = Math.round(ms / 60000);
  if (min < 60) return `${min} min`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h} h${min % 60 ? ` ${min % 60} min` : ""}`;
  const d = Math.floor(h / 24);
  return `${d} d${h % 24 ? ` ${h % 24} h` : ""}`;
}
const promedioMs = (xs) => {
  const v = xs.filter((x) => x != null);
  return v.length ? v.reduce((a, b) => a + b, 0) / v.length : null;
};

/* Anchos de columna que se arrastran desde el borde del encabezado; se
   recuerdan por pantalla en este navegador. */
function useAnchosColumnas(clave, iniciales) {
  const llave = `anchos-columnas:${clave}`;
  const [anchos, setAnchos] = useState(() => {
    try { return { ...iniciales, ...(JSON.parse(localStorage.getItem(llave) || "null") || {}) }; } catch { return iniciales; }
  });
  const guardar = (a) => { try { localStorage.setItem(llave, JSON.stringify(a)); } catch { /* sin almacenamiento: no se recuerda */ } };
  const arrastrar = (col) => (e) => {
    e.preventDefault(); e.stopPropagation();
    const x0 = e.clientX;
    const w0 = anchos[col] || iniciales[col] || 100;
    const mover = (ev) => setAnchos((a) => ({ ...a, [col]: Math.max(44, Math.round(w0 + (ev.clientX - x0))) }));
    const soltar = () => {
      window.removeEventListener("pointermove", mover);
      window.removeEventListener("pointerup", soltar);
      setAnchos((a) => { guardar(a); return a; });
    };
    window.addEventListener("pointermove", mover);
    window.addEventListener("pointerup", soltar);
  };
  const restablecer = () => { setAnchos(iniciales); try { localStorage.removeItem(llave); } catch { /* nada que borrar */ } };
  return { anchos, arrastrar, restablecer };
}

function VistaActividades({ data, persist, persistYa, user, rol, misSedeIds = [], onActualizarSolicitud, onReportar }) {
  const esAdmin = rol === "admin";
  const esCliente = rol === "cliente";
  const verValor = esAdmin || esCliente;       // el técnico no ve costos
  const acciones = useAcciones(data, persist, user);
  const novedad = useReportarNovedad(data, persistYa, user);
  const hoy = fmtDate(new Date());
  const mesIni = `${hoy.slice(0, 7)}-01`;
  const mesFin = fmtDate(new Date(Number(hoy.slice(0, 4)), Number(hoy.slice(5, 7)), 0));

  const sedesAlcance = esAdmin ? data.sedes : data.sedes.filter((s) => misSedeIds.includes(s.id));
  const idsSede = sedesAlcance.map((s) => s.id);
  const referencia = useMemo(() => referenciasDe(data), [data]);

  // Tarjetas (multiselección: sin ninguna elegida se ve todo) y rango de fechas
  const [sedesSel, setSedesSel] = useState([]);
  const [tiposSel, setTiposSel] = useState([]);
  const [soloServicio, setSoloServicio] = useState(false);   // tarjeta Servicio: solo órdenes que llevan servicios
  const [desde, setDesde] = useState(mesIni);
  const [hasta, setHasta] = useState(mesFin);
  const [conAbiertas, setConAbiertas] = useState(true);
  // Filtros de los encabezados. Listas: vacío = sin filtro; marcar varios valores los incluye
  const [f, setF] = useState({ codigo: [], tipo: [], area: [], sede: [], texto: "", crit: [], prog: "", estado: [], valor: [], serv: [], calif: [] });
  const setFiltro = (p) => setF((x) => ({ ...x, ...p }));
  const [orden, setOrden] = useState({ col: "estado", asc: true });
  const [marcadas, setMarcadas] = useState(() => new Set());

  // Ventanas y acciones
  const [abrir, setAbrir] = useState(() => {      // { id, tipo } de una orden; o la solicitud de un aviso push
    if (!SOL_DE_AVISO || esCliente || !(data.solicitudes || []).some((x) => x.id === SOL_DE_AVISO)) return null;
    const id = SOL_DE_AVISO;
    SOL_DE_AVISO = "";
    try { window.history.replaceState(null, "", window.location.pathname); } catch { /* sin historial */ }
    return { id, tipo: "correctivo" };
  });
  const [verSol, setVerSol] = useState(null);       // cliente: id de su solicitud
  const [califPrevia, setCalifPrevia] = useState(0); // estrellas tocadas en la tabla: la orden se abre para escribir el comentario y guardar
  const [programar, setProgramar] = useState(null);   // id de un correctivo sin programar
  const [planificar, setPlanificar] = useState(null); // id de un correctivo sin programar: materiales
  const [activar, setActivar] = useState(null);     // preventivo del plan sin orden
  const [pdf, setPdf] = useState("");

  /* ---- Filas: una por orden (preventiva o correctiva). Los servicios van dentro de la orden ---- */
  const nombreDe = (id) => (id ? usuarioNombre(data.usuarios, id) : "");
  const filas = [];
  {
    (data.ordenes || []).filter((o) => idsSede.includes(o.sedeId) && (esAdmin || esCliente || o.tecnicoId === user.id)).forEach((o) => {
      const v = valorMaterialesOrden(o, referencia);
      filas.push({
        key: o.id, id: o.id, tipo: "preventivo", codigo: o.codigo || "", sedeId: o.sedeId, ubicacion: ubicacionTexto(data.sedes, o),
        titulo: o.tarea || "", criticidad: "", responsable: nombreDe(o.tecnicoId), tecnicoId: o.tecnicoId || "",
        fSol: o.createdAt || "", fProg: o.fechaProgramada || "", estado: o.estado, motivoEspera: o.motivoEspera,
        valor: v.total + valorLineas(o), valorServ: valorLineas(o), desglose: v, cierre: o.cierre, lineas: lineasDe(o),
        calif: 0, mtta: null, mttr: null, minutos: minutosTrabajadosDe(o), tEst: minutosDe(o), raw: o,    // MTTA y MTTR son solo de las correctivas
      });
    });
    if (esAdmin) {
      getPendientes(data).filter((p) => p.tipo === "preventivo" && idsSede.includes(p.sedeId)).forEach((p) => {
        filas.push({
          key: p.key, id: p.key, tipo: "preventivo", codigo: "", sedeId: p.sedeId, ubicacion: ubicacionTexto(data.sedes, p),
          titulo: p.tarea || "", criticidad: "", responsable: "", tecnicoId: "", fSol: "", fProg: "", estado: "pendiente", valor: 0, valorServ: 0,
          lineas: [], calif: 0, mtta: null, mttr: null, plan: p,
        });
      });
    }
  }
  (data.solicitudes || []).filter((s) => idsSede.includes(s.sedeId)
    && (esAdmin || esCliente || s.tecnicoId === user.id)).forEach((s) => {
    const v = valorMaterialesOrden(s, referencia);
    filas.push({
      key: s.id, id: s.id, tipo: "correctivo", codigo: s.codigo || "", sedeId: s.sedeId, ubicacion: ubicacionTexto(data.sedes, s),
      titulo: s.descripcion || "", criticidad: s.criticidad || "", responsable: nombreDe(s.tecnicoId), tecnicoId: s.tecnicoId || "",
      fSol: s.fecha || "", fProg: s.fechaProgramada || "", estado: s.estado, motivoEspera: s.motivoEspera,
      valor: v.total + valorLineas(s), valorServ: valorLineas(s), desglose: v, cierre: s.cierre, lineas: lineasDe(s), origenCodigo: s.origenCodigo,
      calif: Number(s.calificacion) || 0, ...tiemposOrden(s, "correctivo"), minutos: minutosTrabajadosDe(s), tEst: minutosDe(s), raw: s,
      // Infraestructura: muestra su MTTA/MTTR en la fila, pero no entra en los promedios de mantenimiento ni en el Dashboard
      ...(esInfra(s) ? { infra: true } : {}),
    });
  });
  /* ---- Rango de fechas y tarjetas ---- */
  const abierta = (r) => !ESTADOS_CERRADOS.includes(r.estado);
  const atrasada = (r) => ESTADOS_ABIERTOS.includes(r.estado) && r.fProg && r.fProg < hoy;
  const diasAtraso = (r) => Math.round((new Date(`${hoy}T00:00:00`) - new Date(`${r.fProg}T00:00:00`)) / 86400000);
  /* La fecha de referencia es la programada (o la de solicitud si aún no la
     tiene). Lo abierto de antes o sin fecha se sigue viendo, salvo que se
     desmarque, para que ninguna orden pendiente se pierda de vista. */
  const pasaFecha = (r) => {
    if (!desde && !hasta) return true;
    const d = r.fProg || r.fSol;
    if (enRango(d, desde, hasta)) return true;
    return conAbiertas && abierta(r) && (!d || (desde && d < desde));
  };
  const enFecha = filas.filter(pasaFecha);
  const pasaSedes = (r) => !sedesSel.length || sedesSel.includes(r.sedeId);
  const pasaTipos = (r) => !tiposSel.length || tiposSel.includes(r.tipo);
  const pasaServ = (r) => !soloServicio || (r.lineas || []).length > 0;
  const resumen = (rows) => ({ n: rows.length, valor: rows.reduce((a, r) => a + r.valor, 0) });
  const porSede = (id) => resumen(enFecha.filter((r) => r.sedeId === id && pasaTipos(r) && pasaServ(r)));
  const porTipo = (id) => resumen(enFecha.filter((r) => r.tipo === id && pasaSedes(r) && pasaServ(r)));
  // Servicio es un adicional dentro de la orden: cuenta las órdenes que lo llevan y suma solo el valor de sus servicios
  const conServ = enFecha.filter((r) => pasaSedes(r) && pasaTipos(r) && (r.lineas || []).length > 0);
  const resumenServ = { n: conServ.length, valor: conServ.reduce((a, r) => a + (r.valorServ || 0), 0) };
  const alternar = (lista, setLista, id) => setLista(lista.includes(id) ? lista.filter((x) => x !== id) : [...lista, id]);
  const tiposVisibles = TIPOS_ACTIVIDAD;

  /* ---- Tabla: filtros de encabezado y orden ---- */
  const txt = f.texto.trim().toLowerCase();
  const incluye = (vals, q) => vals.some((v) => String(v || "").toLowerCase().includes(q));
  const claves = {
    codigo: (x) => x.codigo || "~", tipo: (x) => x.tipo, area: (x) => (x.infra ? 0 : 1), sede: (x) => sedeNombre(data.sedes, x.sedeId),
    titulo: (x) => x.titulo.toLowerCase(), crit: (x) => -(CRITICIDAD[x.criticidad]?.nivel || 0),
    fProg: (x) => x.fProg || "9999", valor: (x) => x.valor, serv: (x) => (x.lineas || []).length,
    calif: (x) => (califEstado(x) === "pend" ? -1 : x.calif), tEst: (x) => x.tEst || 0, tReal: (x) => x.minutos || 0, mtta: (x) => x.mtta ?? 9e15, mttr: (x) => x.mttr ?? 9e15,
    estado: (x) => `${atrasada(x) ? 0 : 1}${String(ESTADOS_FILTRO.indexOf(x.estado)).padStart(2, "0")}${x.fProg || "9999"}`,
  };
  // Calificación: solo las solicitudes completadas se califican
  // El solicitante califica solo lo que él reportó; lo demás de su sede lo ve sin calificar
  const ajena = (r) => esCliente && r.raw?.solicitanteId !== user.id;
  const califEstado = (r) => (r.tipo !== "correctivo" || r.estado !== "completada" ? "na" : r.calif > 0 ? String(r.calif) : ajena(r) ? "na" : "pend");
  // Valor de cada fila en las columnas con lista, y cómo se muestra
  const valorCol = {
    codigo: (r) => r.codigo || "Sin código", tipo: (r) => r.tipo, area: (r) => (r.infra ? "infra" : "mant"), sede: (r) => r.sedeId,
    crit: (r) => r.criticidad || "sin", estado: (r) => r.estado, valor: (r) => (r.valor > 0 ? money(r.valor) : "Sin valor"),
    serv: (r) => ((r.lineas || []).length ? "con" : "sin"), calif: califEstado,
  };
  const etiquetaCol = {
    tipo: (k) => TIPOS_ACTIVIDAD.find((t) => t.id === k)?.label || k,
    area: (k) => (k === "infra" ? "Infraestructura" : "Mantenimiento"),
    sede: (k) => sedeNombre(data.sedes, k),
    crit: (k) => (k === "sin" ? "Sin definir" : CRITICIDAD[k]?.label || k),
    estado: (k) => (k === "__atrasada" ? "Atrasadas" : ESTADOS[k]?.label || k),
    serv: (k) => (k === "con" ? "Con servicio" : "Sin servicio"),
    calif: (k) => (k === "pend" ? "Pendiente de calificar" : k === "na" ? "No aplica" : `${k} ${k === "1" ? "estrella" : "estrellas"}`),
  };
  const enLista = (col, r) => !f[col].length || f[col].includes(valorCol[col](r))
    || (col === "estado" && f.estado.includes("__atrasada") && atrasada(r));
  const baseTabla = enFecha.filter(pasaSedes).filter(pasaTipos).filter(pasaServ);
  const opcionesDe = (col) => {
    const cuenta = new Map();
    baseTabla.forEach((r) => { const k = valorCol[col](r); cuenta.set(k, (cuenta.get(k) || 0) + 1); });
    const ops = [...cuenta].map(([k, n]) => ({ k, n, label: etiquetaCol[col] ? etiquetaCol[col](k) : String(k) }));
    if (col === "estado") {
      ops.sort((a, b) => ESTADOS_FILTRO.indexOf(a.k) - ESTADOS_FILTRO.indexOf(b.k));
      const n = baseTabla.filter(atrasada).length;
      if (n) ops.unshift({ k: "__atrasada", n, label: "Atrasadas" });
      return ops;
    }
    if (col === "calif") {
      const peso = (k) => (k === "pend" ? 99 : k === "na" ? -1 : Number(k));
      return ops.sort((a, b) => peso(b.k) - peso(a.k));
    }
    return ops.sort((a, b) => a.label.localeCompare(b.label, "es", { numeric: true }));
  };
  const porOrden = (a, b) => {
    const k = claves[orden.col];
    const va = k(a); const vb = k(b);
    const r = typeof va === "number" ? va - vb : String(va).localeCompare(String(vb), "es");
    return orden.asc ? r : -r;
  };
  const visibles = baseTabla
    .filter((r) => ["codigo", "tipo", "area", "sede", "crit", "estado", "valor", "serv", "calif"].every((c) => enLista(c, r))
      && (!txt || incluye([r.titulo, r.detalle, r.ubicacion, r.responsable], txt))
      && (!f.prog || r.fProg === f.prog))
    .sort(porOrden);
  /* Marcadas para descargar: se conservan aunque cambien los filtros. Sin marcas se descarga todo lo filtrado. */
  const idFila = (r) => `${r.tipo}:${r.key}`;
  const descargables = visibles.filter((r) => r.raw);
  const elegidas = marcadas.size ? filas.filter((r) => r.raw && marcadas.has(idFila(r))).sort(porOrden) : [];
  const aDescargar = elegidas.length ? elegidas : descargables;
  const todasMarcadas = descargables.length > 0 && descargables.every((r) => marcadas.has(idFila(r)));
  const marcar = (rows, si) => setMarcadas((m) => {
    const n = new Set(m);
    rows.forEach((r) => (si ? n.add(idFila(r)) : n.delete(idFila(r))));
    return n;
  });
  const totalVisible = visibles.reduce((a, r) => a + r.valor, 0);
  const sinInfra = visibles.filter((r) => !r.infra);
  // Los promedios de mantenimiento no incluyen infraestructura; esta se muestra aparte
  const soloInfraVis = visibles.filter((r) => r.infra);
  const mttaProm = promedioMs(sinInfra.map((r) => r.mtta));
  const mttrProm = promedioMs(sinInfra.map((r) => r.mttr));
  const mttaInfra = promedioMs(soloInfraVis.map((r) => r.mtta));
  const mttrInfra = promedioMs(soloInfraVis.map((r) => r.mttr));
  const pendCalif = visibles.filter((r) => califEstado(r) === "pend").length;

  const descargar = (blob, nombre) => {
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = nombre;
    document.body.appendChild(a); a.click(); document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };
  /* ---- PDF de lo filtrado: primero la tabla con valores y total; luego cada orden con sus fotos ---- */
  const [descarga, setDescarga] = useState(null);   // "pdf" | "csv": diálogo para elegir secciones
  const descargarPDF = async (opc = {}) => {
    const reales = aDescargar;
    if (!reales.length || pdf) return;
    setPdf("Preparando…");
    try {
      const items = reales.map((r) => ({ ...r.raw, tipo: r.tipo, tarea: r.titulo }));
      const valores = new Map(reales.map((r) => [r.id, r.valor]));
      const filtros = elegidas.length ? `Selección de ${elegidas.length} orden(es)` : [
        sedesSel.length ? sedesSel.map((id) => sedeNombre(data.sedes, id)).join(", ") : "Todas las sedes",
        tiposSel.length ? tiposSel.map((id) => TIPOS_ACTIVIDAD.find((t) => t.id === id)?.label).join(", ") : "Todos los tipos",
        soloServicio ? "Con servicio" : null,
        f.area.length ? f.area.map(etiquetaCol.area).join(", ") : null,
        desde || hasta ? `${desde ? fmtDMY(desde) : "…"} a ${hasta ? fmtDMY(hasta) : "…"}` : null,
      ].filter(Boolean).join(" · ");
      const html = construirReporteHTML(items, data, {
        titulo: "Actividades", subtitulo: filtros, emitido: `${fmtDate(new Date())} ${fmtHora(new Date())}`,
      }, { valorDe: (a) => valores.get(a.id) || 0, sinValores: !verValor, sinTiempo: esCliente, secciones: { ...SECCIONES_TODAS, ...opc }, omitirVacias: !!opc.omitirVacias });
      descargar(await generarPDF(html, { onProgreso: setPdf }), `actividades-${fmtDate(new Date())}.pdf`);
    } catch (e) { console.error("[pdf]", e); } finally { setPdf(""); }
  };

  /* ---- Activar un preventivo del plan (crea su orden) ---- */
  const confirmarActivar = ({ tecnicoId, fecha, duracionValor, duracionUnidad }) => {
    const item = activar;
    persist((d) => { const n = siguienteNumero(d, "OT"); return {
      ...d,
      ordenes: [...d.ordenes, {
        id: uid("ot"), codigo: codigoDe("OT", n),
        planId: item.planId, tarea: item.tarea, checklist: checklistDesdePasos(item.procedimientoPasos),
        categoria: item.categoria, frecuencia: item.frecuencia,
        duracionValor, duracionUnidad,
        sedeId: item.sedeId, faseId: item.faseId, activoId: item.activoId,
        tecnicoId, fechaProgramada: fecha, fechaCompletada: "",
        estado: "programada", foto: "",
        observaciones: lineaRegistro(user?.nombre, `Orden creada desde el plan · Responsable: ${usuarioNombre(d.usuarios, tecnicoId)} · Programada para ${fmtDMY(fecha)}`, undefined, momentoDeProgramacion(fecha)),
        materiales: [], materialesEstado: "", consumos: [], reprogramaciones: [],
        createdAt: fmtDate(new Date()),
      }],
      otCounter: n + 1,
    }; });
    setActivar(null);
  };

  /* Programar un correctivo sin agendar (como en Programación) */
  const pendienteProg = programar ? getPendientes(data).find((p) => p.solicitudId === programar) : null;
  const confirmarProgramar = ({ tecnicoId, fecha, duracionValor, duracionUnidad }) => {
    const id = programar;
    persist((d) => ({
      ...d,
      solicitudes: d.solicitudes.map((x) => (x.id === id ? {
        ...x, tecnicoId, fechaProgramada: fecha, duracionValor, duracionUnidad, estado: fecha ? "programada" : "pendiente",
        observaciones: conRegistro(x.observaciones, [lineaRegistro(user?.nombre, `Activada · Responsable: ${usuarioNombre(d.usuarios, tecnicoId)}${fecha ? ` · Programada para ${fmtDMY(fecha)}` : " · sin fecha"}`, undefined, momentoDeProgramacion(fecha))]),
      } : x)),
    }));
    setProgramar(null);
  };

  /* ---- Piezas de la tabla: letra y espacios compactos, columnas que se ajustan ---- */
  const COLUMNAS_TODAS = [
    { id: "sel", w: 24 }, { id: "codigo", w: 78 }, { id: "tipo", w: 78 }, { id: "area", w: 88 }, { id: "sede", w: 112 }, { id: "titulo", w: 250 }, { id: "crit", w: 74 },
    { id: "fProg", w: 88 }, { id: "estado", w: 100 }, { id: "serv", w: 70 },
    ...(verValor ? [{ id: "valor", w: 96 }] : []),
    { id: "calif", w: 96 }, ...(!esCliente ? [{ id: "tEst", w: 62 }, { id: "tReal", w: 62 }] : []), { id: "mtta", w: 72 }, { id: "mttr", w: 72 }, { id: "acc", w: 120 },
  ];
  const ROTULO_COL = { tipo: "Tipo", area: "Área", sede: "Sede", titulo: "Descripción / Trabajo", crit: "Criticidad", fProg: "F. programada", estado: "Estado", serv: "Servicio",
    valor: "Valor", calif: "Calificación", tEst: "T_Est (tiempo estimado)", tReal: "T_Real (tiempo trabajado)", mtta: "MTTA", mttr: "MTTR" };
  // Columnas que se ocultan a gusto de cada usuario (se recuerdan en este navegador)
  const llaveOcultas = `columnas-ocultas:actividades-${rol}`;
  const [ocultas, setOcultas] = useState(() => { try { return JSON.parse(localStorage.getItem(llaveOcultas) || "[]"); } catch { return []; } });
  const [menuCols, setMenuCols] = useState(false);
  const alternarCol = (id) => setOcultas((o) => {
    const n = o.includes(id) ? o.filter((x) => x !== id) : [...o, id];
    try { localStorage.setItem(llaveOcultas, JSON.stringify(n)); } catch { /* sin almacenamiento */ }
    return n;
  });
  const mostrar = (id) => !ocultas.includes(id);
  const COLUMNAS = COLUMNAS_TODAS.filter((c) => mostrar(c.id));
  const { anchos, arrastrar, restablecer } = useAnchosColumnas(`actividades-${rol}`, Object.fromEntries(COLUMNAS_TODAS.map((c) => [c.id, c.w])));
  const anchoTotal = COLUMNAS.reduce((a, c) => a + (anchos[c.id] || c.w), 0);
  const th = "relative px-1.5 py-1 text-[8px] font-semibold uppercase tracking-wide text-left";
  const td = "px-1.5 py-0.5 align-top";
  // Encabezado: clic en el nombre ordena; el embudo filtra (varios valores, como en Excel); el borde derecho ajusta el ancho
  const cab = (col, label, filtro, extra = "") => !mostrar(col) ? null : (
    <th className={`${th} ${extra}`} style={{ ...cSlate, width: anchos[col] }}>
      <span className="inline-flex items-center gap-1 max-w-full">
        <button type="button" onClick={() => setOrden((o) => ({ col, asc: o.col === col ? !o.asc : true }))}
          className="uppercase text-left" style={orden.col === col ? cChar : cSlate}>
          {label}{orden.col === col ? (orden.asc ? " ▲" : " ▼") : ""}
        </button>
        {filtro}
      </span>
      <span role="separator" aria-label={`Ajustar ancho de ${label}`} onPointerDown={arrastrar(col)}
        className="absolute right-0 top-0 h-full w-1.5 cursor-col-resize hover:bg-black/10" style={{ touchAction: "none" }} />
    </th>
  );
  const filtroLista = (col, titulo) => (
    <FiltroColumna titulo={titulo} opciones={opcionesDe(col)} valor={f[col]} onChange={(v) => setFiltro({ [col]: v })} />
  );
  const accion = (texto, color, onClick) => (
    <button type="button" onClick={onClick} className="text-[8.8px] font-semibold whitespace-nowrap" style={{ color }}>{texto}</button>
  );
  const mini = (el) => <span style={{ zoom: 0.8, display: "inline-block" }}>{el}</span>;
  // Tarjetas cortas: título y total en dos líneas, el nº de órdenes al lado
  const tarjeta = ({ clave, activa, color, titulo, n, valor, onClick }) => (
    <button key={clave} type="button" onClick={onClick} aria-pressed={activa}
      className="text-left rounded-md px-2 py-1 border"
      style={{ background: activa ? `${color}14` : "white", borderColor: activa ? color : COLORS.line, borderLeft: `3px solid ${color}` }}>
      <p className="text-[9px] font-semibold uppercase tracking-wide whitespace-nowrap" style={{ color: activa ? color : COLORS.slate }}>{titulo}</p>
      <p className="text-xs font-bold whitespace-nowrap" style={cChar}>
        {verValor ? money(valor) : n}
        {verValor && <span className="ml-1 text-[9px] font-normal" style={cSlate}>· {n}</span>}
      </p>
    </button>
  );
  const ordenAbierta = abrir && (abrir.tipo === "preventivo" ? data.ordenes : data.solicitudes).find((x) => x.id === abrir.id);
  const solVista = verSol && (data.solicitudes || []).find((x) => x.id === verSol);
  const nCols = COLUMNAS.length;
  const nOcultables = COLUMNAS_TODAS.filter((c) => ROTULO_COL[c.id]).length;
  const grupo = "flex gap-1.5 flex-wrap items-stretch w-full sm:w-auto pb-2 sm:pb-0 sm:pr-3 sm:mr-3 border-b sm:border-b-0 sm:border-r";

  return (
    <div className="mt-4 space-y-3">
      <div className="flex items-start gap-2 flex-wrap">
        <p className="text-xs flex-1 min-w-48" style={cSlate}>
          {esCliente ? "Solicitudes y preventivos de tu sede en una sola tabla. " : "Preventivos y correctivos en una sola tabla; el servicio es un adicional dentro de la orden. "}
          Elige tarjetas para acotar por sede, tipo y fechas, y filtra desde cada encabezado.
        </p>
        <button type="button" onClick={() => setDescarga("pdf")} disabled={!aDescargar.length || !!pdf}
          className="flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-md border bg-white disabled:opacity-50"
          style={{ borderColor: COLORS.line, color: COLORS.charcoal }}>
          <Download size={13} /> {pdf || `Descargar PDF (${aDescargar.length})`}
        </button>
        <button type="button" onClick={() => setDescarga("csv")}
          disabled={!aDescargar.length}
          className="flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-md border bg-white disabled:opacity-50"
          style={{ borderColor: COLORS.line, color: COLORS.charcoal }}>
          <FileText size={13} /> Excel ({aDescargar.length})
        </button>
        {descarga && (
          <ModalDescarga formato={descarga} contar={aDescargar.length}
            titulo={descarga === "pdf" ? "Descargar PDF" : "Descargar Excel (CSV)"}
            onClose={() => setDescarga(null)}
            onConfirm={(opc) => {
              const f = descarga; setDescarga(null);
              if (f === "pdf") descargarPDF(opc);
              else exportarActividadesCSV(aDescargar, data, { conValores: verValor, secciones: opc, omitirVacias: !!opc.omitirVacias });
            }} />
        )}
        {(esAdmin || onReportar) && (
          <button type="button" onClick={() => (onReportar ? onReportar() : novedad.setNuevo(true))}
            className="flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-md border bg-white"
            style={{ borderColor: COLORS.orange, color: COLORS.orange }}>
            <Plus size={13} /> Reportar novedad
          </button>
        )}
      </div>
      {novedad.msg && (
        <div className="text-sm rounded-md p-3 flex items-center gap-2" style={{ background: `${COLORS.verde}15`, color: COLORS.verde }}>
          <CheckCircle2 size={16} /> {novedad.msg}
        </div>
      )}

      {/* Tarjetas: sede | tipo y servicio | fechas (separadas; en el celular cada grupo ocupa su fila) */}
      <div className="flex flex-wrap gap-y-2 items-stretch">
        {sedesAlcance.length > 1 && (
          <div className={grupo} style={bLine}>
            {sedesAlcance.map((s) => {
              const r = porSede(s.id);
              return tarjeta({ clave: s.id, activa: sedesSel.includes(s.id), color: sedeColor(data.sedes, s.id), titulo: s.nombre, n: r.n, valor: r.valor,
                onClick: () => alternar(sedesSel, setSedesSel, s.id) });
            })}
          </div>
        )}
        <div className={grupo} style={bLine}>
          {tiposVisibles.map((t) => {
            const r = porTipo(t.id);
            return tarjeta({ clave: t.id, activa: tiposSel.includes(t.id), color: tipoMeta(t.id).color, titulo: t.label, n: r.n, valor: r.valor,
              onClick: () => alternar(tiposSel, setTiposSel, t.id) });
          })}
          {tarjeta({ clave: "servicio", activa: soloServicio, color: TIPO_SERVICIO_COLOR, titulo: "Servicio", n: resumenServ.n, valor: resumenServ.valor,
            onClick: () => setSoloServicio(!soloServicio) })}
        </div>
        <div className={`${grupo} items-center`} style={bLine}>
          <div className="rounded-md px-2 py-1 border bg-white flex flex-col gap-0.5" style={{ borderColor: COLORS.line }}>
            <div className="flex items-center gap-1.5 flex-wrap">
              <p className="text-[9px] font-semibold uppercase tracking-wide" style={cSlate}>Fecha</p>
              <input type="date" value={desde} max={hasta || undefined} onChange={(e) => setDesde(e.target.value)}
                className="border rounded px-1 py-0 text-[10px] bg-white" style={inputStyle} title="Desde" />
              <span className="text-[10px]" style={cSlate}>a</span>
              <input type="date" value={hasta} min={desde || undefined} onChange={(e) => setHasta(e.target.value)}
                className="border rounded px-1 py-0 text-[10px] bg-white" style={inputStyle} title="Hasta" />
              <button type="button" onClick={() => { setDesde(mesIni); setHasta(mesFin); }} className="text-[10px] font-semibold" style={cOrange}>Mes actual</button>
            </div>
            <label className="flex items-center gap-1 text-[9px]" style={cSlate} title="Muestra también lo abierto de fechas anteriores y lo que aún no tiene fecha">
              <input type="checkbox" checked={conAbiertas} onChange={(e) => setConAbiertas(e.target.checked)} />
              Incluir abiertas anteriores y sin fecha
            </label>
          </div>
        </div>
      </div>

      {/* Servicios del modelo anterior que aún no se integran a su orden */}
      {esAdmin && (data.servicios || []).length > 0 && (
        <div className="rounded-md p-2.5 border text-xs" style={{ borderColor: COLORS.ambar, background: `${COLORS.ambar}12`, color: COLORS.charcoal }}>
          Hay <b>{(data.servicios || []).length} servicio(s) del modelo anterior</b> que ya no se ven aquí. Intégralos como órdenes desde el módulo <b>Servicios</b>.
        </div>
      )}

      <div className="flex items-center justify-end gap-3 -mb-1">
        {elegidas.length > 0 && (
          <span className="text-[10px] font-semibold mr-auto" style={cChar}>
            {elegidas.length} marcada(s) para descargar{" "}
            <button type="button" onClick={() => setMarcadas(new Set())} className="ml-1 font-semibold" style={cOrange}>Quitar marcas</button>
          </span>
        )}
        {pendCalif > 0 && <span className="text-[10px]" style={cSlate}>{pendCalif} pendiente(s) de calificar</span>}
        <button type="button" onClick={restablecer} className="text-[10px] font-semibold" style={cSlate} title="Volver al ancho original de las columnas">Restablecer columnas</button>
        <div className="relative">
          <button type="button" onClick={() => setMenuCols((v) => !v)} aria-expanded={menuCols}
            className="flex items-center gap-1 text-[10px] font-semibold px-2 py-1 rounded-md border bg-white" style={{ borderColor: COLORS.line, color: COLORS.charcoal }}>
            <Columns3 size={11} /> Columnas{ocultas.length ? ` (${nOcultables - ocultas.filter((id) => COLUMNAS_TODAS.some((c) => c.id === id)).length}/${nOcultables})` : ""}
          </button>
          {menuCols && (
            <div className="absolute right-0 z-30 mt-1 w-56 rounded-md border bg-white shadow-lg p-2 space-y-0.5" style={{ borderColor: COLORS.line }}>
              <p className="text-[9px] font-semibold uppercase tracking-wide px-1 pb-1" style={cSlate}>Campos a mostrar</p>
              {COLUMNAS_TODAS.filter((c) => ROTULO_COL[c.id]).map((c) => (
                <label key={c.id} className="flex items-center gap-2 px-1 py-0.5 text-[11px] cursor-pointer rounded hover:bg-black/5" style={cChar}>
                  <input type="checkbox" checked={mostrar(c.id)} onChange={() => alternarCol(c.id)} />
                  {ROTULO_COL[c.id]}
                </label>
              ))}
              <button type="button" onClick={() => { setOcultas([]); try { localStorage.removeItem(llaveOcultas); } catch { /* sin almacenamiento */ } }}
                className="w-full text-left text-[10px] font-semibold px-1 pt-1" style={cOrange}>Mostrar todas</button>
            </div>
          )}
        </div>
      </div>
      <div className="overflow-x-auto border rounded-md bg-white" style={bLine}>
        <table className="text-[9.6px] leading-tight text-left" style={{ tableLayout: "fixed", width: anchoTotal, minWidth: "100%" }}>
          <colgroup>{COLUMNAS.map((c) => <col key={c.id} style={{ width: anchos[c.id] || c.w }} />)}</colgroup>
          <thead>
            <tr style={{ background: COLORS.cream }}>
              <th className="px-1.5 py-1 text-left">
                <input type="checkbox" checked={todasMarcadas} disabled={!descargables.length} onChange={(e) => marcar(descargables, e.target.checked)}
                  aria-label="Marcar todo lo filtrado para descargar" title="Marcar todo lo filtrado para descargar" className="w-3 h-3 align-middle" />
              </th>
              {cab("codigo", "Código", filtroLista("codigo", "Código"))}
              {cab("tipo", "Tipo", filtroLista("tipo", "Tipo"))}
              {cab("area", "Área", filtroLista("area", "Área"))}
              {cab("sede", "Sede", filtroLista("sede", "Sede"))}
              {cab("titulo", "Descripción / Trabajo", <FiltroColumna tipo="texto" titulo="Descripción / Trabajo" valor={f.texto} onChange={(v) => setFiltro({ texto: v })} />)}
              {cab("crit", "Criticidad", filtroLista("crit", "Criticidad"))}
              {cab("fProg", "F. programada", <FiltroColumna tipo="fecha" titulo="F. programada" valor={f.prog} onChange={(v) => setFiltro({ prog: v })} />)}
              {cab("estado", "Estado", filtroLista("estado", "Estado"))}
              {cab("serv", "Servicio", filtroLista("serv", "Servicio"))}
              {verValor && cab("valor", "Valor", filtroLista("valor", "Valor"), "text-right")}
              {cab("calif", "Calificación", filtroLista("calif", "Calificación"))}
              {!esCliente && cab("tEst", "T_Est")}
              {!esCliente && cab("tReal", "T_Real")}
              {cab("mtta", "MTTA")}
              {cab("mttr", "MTTR")}
              <th className={th} style={{ width: anchos.acc }} />
            </tr>
          </thead>
          <tbody>
            {visibles.length === 0 && (
              <tr><td colSpan={nCols} className="px-2 py-4 text-center" style={cSlate}>Nada coincide con las tarjetas y los filtros.</td></tr>
            )}
            {visibles.map((r) => {
              const sinProgramar = r.tipo === "correctivo" && r.estado === "pendiente" && !r.infra;
              const ce = califEstado(r);
              return (
                <tr key={`${r.tipo}:${r.key}`} style={{ borderTop: `1px solid ${COLORS.line}`, background: atrasada(r) ? `${COLORS.rojo}08` : "white" }}>
                  <td className={td}>
                    {r.raw && <input type="checkbox" checked={marcadas.has(idFila(r))} onChange={(e) => marcar([r], e.target.checked)}
                      aria-label={`Marcar ${r.codigo || r.titulo} para descargar`} className="w-3 h-3 align-middle" />}
                  </td>
                  <td className={`${td} font-bold break-words`} style={cChar}>
                    {r.codigo || <span style={cSlate}>—</span>}
                    {adjuntosDe(r.raw).length > 0 && <span className="block"><Clip item={r.raw} /></span>}
                    {r.origenCodigo && <span className="block text-[7.2px] font-semibold" style={cSlate}>de {r.origenCodigo}</span>}
                  </td>
                  {mostrar("tipo") && (
                    <td className={td}>{mini(<TipoChip tipo={r.tipo} />)}</td>
                  )}
                  {mostrar("area") && (
                    <td className={`${td} break-words`} style={r.infra ? { color: "#7B5EA7", fontWeight: 600 } : cSlate}>{r.infra ? "Infraestructura" : "Mantenimiento"}</td>
                  )}
                  {mostrar("sede") && (
                    <td className={`${td} break-words`} style={cChar}>
                      {sedeNombre(data.sedes, r.sedeId)}
                      <span className="block text-[8px]" style={cSlate}>{r.ubicacion.split(" · ").slice(0, -1).join(" · ")}</span>
                    </td>
                  )}
                  {mostrar("titulo") && (
                    <td className={`${td} break-words`} style={cChar}>
                      {r.titulo || <span style={{ color: COLORS.orange }}>Sin definir</span>}
                      {r.cierre === "paliativo" && <span className="text-[7.2px] font-semibold block" style={{ color: COLORS.ambar }}>Paliativa</span>}
                    </td>
                  )}
                  {mostrar("crit") && (
                    <td className={td}>
                      {r.criticidad && CRITICIDAD[r.criticidad] ? mini(<Chip color={CRITICIDAD[r.criticidad].color}>{CRITICIDAD[r.criticidad].label}</Chip>) : <span style={cSlate}>—</span>}
                    </td>
                  )}
                  {mostrar("fProg") && (
                    <td className={`${td} break-words`} style={atrasada(r) ? { color: COLORS.rojo, fontWeight: 600 } : cSlate}>
                      {r.fProg || "—"}
                      {atrasada(r) && <span className="block text-[7.2px]">{diasAtraso(r)} día(s) de atraso</span>}
                    </td>
                  )}
                  {mostrar("estado") && (
                    <td className={td}>{mini(<EstadoChip estado={r.estado} motivo={r.motivoEspera} />)}</td>
                  )}
                  {mostrar("serv") && (
                    <td className={td}>
                      {r.lineas?.length > 0 ? (
                        <span className="inline-flex flex-col leading-tight" title={r.lineas.map((l) => `${l.tipo}: ${l.detalle}`).join("\n")}>
                          <span className="text-[8px] font-bold uppercase tracking-wide" style={{ color: TIPO_SERVICIO_COLOR }}>Servicio{r.lineas.length > 1 ? ` ×${r.lineas.length}` : ""}</span>
                          {esAdmin && r.lineas.some((l) => l.estado === "por_valorar") && <span className="text-[7.2px]" style={{ color: COLORS.ambar }}>por valorar</span>}
                        </span>
                      ) : <span style={cSlate}>—</span>}
                    </td>
                  )}
                  {verValor && mostrar("valor") && (
                    <td className={`${td} text-right`}>
                      {r.valor > 0 ? <b style={cOrange}>{money(r.valor)}</b> : <span style={cSlate}>—</span>}
                      {(r.desglose?.total > 0 || r.valorServ > 0) && (
                        <span className="block text-[7.2px]" style={cSlate}>
                          {[r.desglose?.total > 0 && `mat. ${money(r.desglose.total)}`, r.valorServ > 0 && `serv. ${money(r.valorServ)}`].filter(Boolean).join(" · ")}
                        </span>
                      )}
                    </td>
                  )}
                  {mostrar("calif") && (
                    <td className={td} title={r.raw?.comentarioCalif || undefined}>
                      {ce === "na" ? <span style={cSlate}>—</span>
                        : esCliente && !ajena(r) ? (
                          <Estrellas valor={r.calif} size={11}
                            onChange={(n) => { setCalifPrevia(n); setVerSol(r.id); }} />
                        ) : ce === "pend" ? mini(<Chip color={COLORS.ambar}>Pendiente</Chip>)
                        : <Estrellas valor={r.calif} size={10} readOnly />}
                    </td>
                  )}
                  {!esCliente && mostrar("tEst") && (
                    <td className={`${td} whitespace-nowrap`} style={cSlate} title="Tiempo estimado de la actividad">{r.tEst > 0 ? fmtMin(r.tEst) : "—"}</td>
                  )}
                  {!esCliente && mostrar("tReal") && (
                    <td className={`${td} whitespace-nowrap font-semibold`} title={r.tEst > 0 && r.minutos > 0 ? `Desviación: ${r.minutos - r.tEst > 0 ? "+" : ""}${fmtMin(Math.abs(r.minutos - r.tEst)) === "—" ? "0 min" : fmtMin(Math.abs(r.minutos - r.tEst))} frente al estimado` : "Tiempo trabajado según las actualizaciones"}
                      style={{ color: r.minutos > 0 && r.tEst > 0 ? (r.minutos > r.tEst ? COLORS.rojo : COLORS.verde) : COLORS.charcoal }}>
                      {r.minutos > 0 ? fmtMin(r.minutos) : "—"}
                    </td>
                  )}
                  {mostrar("mtta") && (
                    <td className={`${td} whitespace-nowrap`} style={cChar}>{fmtTiempo(r.mtta)}</td>
                  )}
                  {mostrar("mttr") && (
                    <td className={`${td} whitespace-nowrap`} style={cChar}>{fmtTiempo(r.mttr)}</td>
                  )}
                  <td className={`${td} text-right`}>
                    <div className="flex items-center gap-1.5 justify-end flex-wrap">
                      {esCliente ? (
                        r.tipo === "preventivo"
                          ? accion("Ver", COLORS.charcoal, () => setAbrir({ id: r.id, tipo: "preventivo" }))
                          : accion(ce === "pend" ? "Calificar" : "Ver", ce === "pend" ? COLORS.orange : COLORS.charcoal, () => { setCalifPrevia(0); setVerSol(r.id); })
                      ) : r.plan ? accion("Programar", COLORS.orange, () => setActivar(r.plan)) : (
                        <>
                          {/* Sin programar: se agenda o se planifican sus materiales y servicios, como en Programación */}
                          {sinProgramar && (
                            <>
                              {accion("Programar", COLORS.orange, () => setProgramar(r.id))}
                              {accion(`Planificar${(r.raw.necesidades || []).some((n) => n.estado !== "cancelado" && !n.noRequerido) || r.lineas.length ? " ✓" : ""}`, COLORS.charcoal, () => setPlanificar(r.id))}
                            </>
                          )}
                          {accion("Abrir", COLORS.charcoal, () => setAbrir({ id: r.id, tipo: r.tipo }))}
                        </>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
          {visibles.length > 0 && (
            <tfoot>
              <tr style={{ borderTop: `2px solid ${COLORS.line}`, background: COLORS.cream }}>
                <td colSpan={Math.max(1, COLUMNAS.filter((c) => ["sel", "codigo", "tipo", "area", "sede", "titulo", "crit", "fProg", "estado", "serv"].includes(c.id)).length)} className="px-1.5 py-1 text-[8.8px] font-semibold" style={cChar}>
                  {visibles.length} actividad(es)
                  {visibles.some(atrasada) ? ` · ${visibles.filter(atrasada).length} atrasada(s)` : ""}
                </td>
                {verValor && mostrar("valor") && <td className="px-1.5 py-1 text-right font-bold" style={cOrange}>{money(totalVisible)}</td>}
                {mostrar("calif") && <td />}
                {!esCliente && mostrar("tEst") && <td className="px-1.5 py-1 text-[8px] font-semibold whitespace-nowrap" style={cSlate} title="Suma de lo filtrado">{fmtMin(sinInfra.reduce((a, r) => a + (r.tEst || 0), 0))}</td>}
                {!esCliente && mostrar("tReal") && <td className="px-1.5 py-1 text-[8px] font-semibold whitespace-nowrap" style={cChar} title="Suma de lo filtrado">{fmtMin(sinInfra.reduce((a, r) => a + (r.minutos || 0), 0))}</td>}
                {mostrar("mtta") && <td className="px-1.5 py-1 text-[8px] font-semibold whitespace-nowrap" style={cChar} title="Promedio de lo filtrado, sin infraestructura">prom. {fmtTiempo(mttaProm)}{soloInfraVis.length > 0 && <span className="block" style={{ color: "#7B5EA7" }}>infra {fmtTiempo(mttaInfra)}</span>}</td>}
                {mostrar("mttr") && <td className="px-1.5 py-1 text-[8px] font-semibold whitespace-nowrap" style={cChar} title="Promedio de lo filtrado, sin infraestructura">prom. {fmtTiempo(mttrProm)}{soloInfraVis.length > 0 && <span className="block" style={{ color: "#7B5EA7" }}>infra {fmtTiempo(mttrInfra)}</span>}</td>}
                <td />
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      {novedad.nuevo && (
        <ModalReportarNovedad data={data} sedes={data.sedes} user={user} elegirSolicitante
          onSubmit={novedad.crearCorrectivo} onClose={() => novedad.setNuevo(false)} />
      )}
      {ordenAbierta && (
        <Modal title={ordenAbierta.codigo} onClose={() => setAbrir(null)} wide>
          {esCliente ? (
            <DetalleActividad item={{ ...ordenAbierta, tipo: abrir.tipo }} data={data} onClose={() => setAbrir(null)} />
          ) : (
          <TarjetaActividad item={{ ...ordenAbierta, tipo: abrir.tipo, ...(abrir.tipo === "correctivo" ? { tarea: ordenAbierta.descripcion } : {}) }}
            data={data} acciones={acciones} rol={esAdmin ? "admin" : "tecnico"} permitirReasignar={esAdmin} abiertoInicial onCompletada={() => setAbrir(null)} />
          )}
        </Modal>
      )}
      {solVista && (
        <Modal title={solVista.codigo} onClose={() => { setVerSol(null); setCalifPrevia(0); }} wide>
          <TarjetaSolicitudMia s={solVista} data={data} califInicial={califPrevia} ajena={solVista.solicitanteId !== user.id}
            onCalificar={(patch) => onActualizarSolicitud?.(solVista.id, patch)}
            onActualizar={(patch) => onActualizarSolicitud?.(solVista.id, patch)} />
        </Modal>
      )}
      {planificar && <ModalPlanificar data={data} acciones={acciones} solicitudId={planificar} supervisor={esAdmin} onClose={() => setPlanificar(null)} />}
      {pendienteProg && (
        <Modal title="Programar actividad" onClose={() => setProgramar(null)}>
          <FormActivar item={pendienteProg} data={data} soloTecnico={esAdmin ? undefined : user}
            onConfirm={confirmarProgramar} onClose={() => setProgramar(null)} />
        </Modal>
      )}
      {activar && (
        <Modal title="Activar preventivo" onClose={() => setActivar(null)}>
          <FormActivar item={activar} data={data} onConfirm={confirmarActivar} onClose={() => setActivar(null)} />
        </Modal>
      )}
    </div>
  );
}

/* ============================================================================
   REINICIO DE DATOS  ·  para ciclos de prueba
   Los usuarios nunca se borran: sin ellos nadie podría entrar al sistema.
   Borrar sedes arrastra todo lo que cuelga de ellas, porque una actividad
   sin su activo quedaría huérfana y rompería los indicadores.
   ========================================================================= */

function AdminReinicio({ data, persist }) {
  const [sel, setSel] = useState({ actividades: true, planes: true, bodega: false, sedes: false, resumenes: true });
  const [confirmar, setConfirmar] = useState(false);
  const [hecho, setHecho] = useState("");

  const nActividades = (data.ordenes || []).length + (data.solicitudes || []).length + (data.servicios || []).length;
  const nPlanes = (data.planes || []).length;
  const nBodega = (data.stock || []).length;
  const nActivos = flattenActivos(data.sedes).length;
  const nResumenes = Object.keys(data.resumenesMes || {}).length;

  // Borrar sedes obliga a borrar lo que depende de ellas
  const sedesArrastra = sel.sedes;
  const efectivo = {
    actividades: sel.actividades || sedesArrastra,
    planes: sel.planes || sedesArrastra,
    bodega: sel.bodega || sedesArrastra,
    sedes: sel.sedes,
    resumenes: sel.resumenes || sedesArrastra,
  };

  const grupos = [
    { id: "actividades", label: "Actividades", detalle: `${nActividades} entre órdenes, solicitudes y servicios`, n: nActividades },
    { id: "planes", label: "Planes de mantenimiento", detalle: `${nPlanes} planes con sus procedimientos y aplicaciones`, n: nPlanes },
    { id: "bodega", label: "Bodega", detalle: `${nBodega} artículos en stock`, n: nBodega },
    { id: "resumenes", label: "Resúmenes de gestión", detalle: `${nResumenes} mes(es) generados`, n: nResumenes },
    { id: "sedes", label: "Sedes, fases y activos", detalle: `${data.sedes.length} sedes · ${nActivos} activos`, n: data.sedes.length, peligroso: true },
  ];

  const algoSeleccionado = Object.values(efectivo).some(Boolean);

  const ejecutar = () => {
    const d = { ...data };

    if (efectivo.actividades) {
      // El reinicio también es un borrado a propósito: se registran todos
      marcarBorrado("ordenes", data.ordenes.map((o) => o.id));
      marcarBorrado("solicitudes", data.solicitudes.map((x) => x.id));
      marcarBorrado("servicios", (data.servicios || []).map((x) => x.id));
      d.ordenes = []; d.solicitudes = []; d.servicios = [];
      d.otCounter = 1; d.solCounter = 1; d.srvCounter = 1;
    }
    if (efectivo.planes) d.planes = [];
    if (efectivo.bodega) d.stock = [];
    if (efectivo.resumenes) d.resumenesMes = {};
    if (efectivo.sedes) {
      d.sedes = [];
      // Los usuarios conservan su rol pero pierden el alcance de sedes borradas
      d.usuarios = d.usuarios.map((u) => ({ ...u, sedeIds: [] }));
    }

    persist(d);
    const partes = grupos.filter((g) => efectivo[g.id]).map((g) => g.label.toLowerCase());
    setHecho(`Se limpiaron: ${partes.join(", ")}. Los ${data.usuarios.length} usuarios se conservaron.`);
    setConfirmar(false);
    setTimeout(() => setHecho(""), 8000);
  };

  return (
    <div className="mt-3">
      <p className="text-xs mb-3" style={cSlate}>
        Vacía las colecciones que elijas para volver a cargar información desde cero.
        Los usuarios y sus claves nunca se borran.
      </p>

      <div className="space-y-2">
        {grupos.map((g) => {
          const marcado = efectivo[g.id];
          const forzado = marcado && !sel[g.id];
          return (
            <button key={g.id} onClick={() => setSel({ ...sel, [g.id]: !sel[g.id] })}
              className="w-full flex items-start gap-2.5 border rounded-md p-2.5 text-left"
              style={{
                borderColor: marcado ? (g.peligroso ? COLORS.rojo : COLORS.orange) : COLORS.line,
                background: marcado ? (g.peligroso ? `${COLORS.rojo}0D` : `${COLORS.orange}0D`) : "white",
              }}>
              <span className="w-4 h-4 rounded border flex items-center justify-center shrink-0 mt-0.5"
                style={{
                  borderColor: marcado ? (g.peligroso ? COLORS.rojo : COLORS.orange) : COLORS.line,
                  background: marcado ? (g.peligroso ? COLORS.rojo : COLORS.orange) : "white",
                }}>
                {marcado && <CheckCircle2 size={11} color="white" />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="text-xs font-semibold flex items-center gap-1.5" style={cChar}>
                  {g.label}
                  {g.peligroso && <Chip color={COLORS.rojo}>arrastra todo</Chip>}
                  {forzado && <Chip color={COLORS.slate}>incluido</Chip>}
                </span>
                <span className="text-[10px] block" style={cSlate}>{g.detalle}</span>
              </span>
              <Chip color={g.n > 0 ? COLORS.charcoal : COLORS.slate}>{g.n}</Chip>
            </button>
          );
        })}
      </div>

      {sedesArrastra && (
        <p className="text-[11px] rounded-md p-2.5 mt-2.5" style={{ background: `${COLORS.rojo}12`, color: COLORS.charcoal }}>
          Al borrar las sedes también se eliminan planes, actividades y bodega, porque todos cuelgan de un activo.
          Los usuarios se conservan, pero quedarán sin sedes asignadas: tendrás que reasignarlas en Usuarios.
        </p>
      )}

      <div className="mt-3 pt-3 border-t" style={bLine}>
        {!confirmar ? (
          <button onClick={() => setConfirmar(true)} disabled={!algoSeleccionado}
            className="w-full py-2.5 rounded-md font-semibold text-sm text-white disabled:opacity-40"
            style={{ background: COLORS.charcoal }}>
            Limpiar lo seleccionado
          </button>
        ) : (
          <div className="space-y-2">
            <p className="text-xs font-semibold text-center" style={{ color: COLORS.rojo }}>
              Esta acción no se puede deshacer. ¿Continuar?
            </p>
            <div className="flex gap-2">
              <button onClick={() => setConfirmar(false)}
                className="flex-1 py-2.5 rounded-md font-semibold text-sm border"
                style={{ borderColor: COLORS.line, color: COLORS.charcoal }}>
                Cancelar
              </button>
              <button onClick={ejecutar}
                className="flex-1 py-2.5 rounded-md font-semibold text-sm text-white"
                style={{ background: COLORS.rojo }}>
                Sí, limpiar
              </button>
            </div>
          </div>
        )}
      </div>

      {hecho && (
        <div className="text-sm rounded-md p-3 mt-3 flex items-start gap-2" style={{ background: `${COLORS.verde}15`, color: COLORS.verde }}>
          <CheckCircle2 size={16} className="shrink-0 mt-0.5" /> {hecho}
        </div>
      )}
    </div>
  );
}

/* Catálogo de categorías de los planes preventivos. Renombrar actualiza
   también los planes y las órdenes que la usan, para que reportes y
   filtros sigan agrupando igual. Solo se puede eliminar una categoría que
   ningún plan esté usando. */
function AdminCategorias({ data, persist }) {
  const categorias = data.categorias?.length ? data.categorias : CATEGORIAS_BASE;
  const [nueva, setNueva] = useState("");
  const [editando, setEditando] = useState(null);   // { original, valor }
  const [q, setQ] = useState("");
  const [msg, setMsg] = useState(null);             // { tipo: "ok" | "error", texto }

  const norm = (t) => t.trim().replace(/\s+/g, " ").toUpperCase();
  const existe = (nombre, salvo) => categorias.some((c) => c !== salvo && sinTildes(c) === sinTildes(nombre));
  const usoPlanes = (c) => (data.planes || []).filter((p) => p.categoria === c).length;
  const usoOrdenes = (c) => (data.ordenes || []).filter((o) => o.categoria === c).length;
  const avisar = (tipo, texto) => { setMsg({ tipo, texto }); setTimeout(() => setMsg(null), 4000); };

  const agregar = () => {
    const v = norm(nueva);
    if (!v) return;
    if (existe(v)) return avisar("error", `Ya existe la categoría "${v}".`);
    persist((d) => ({ ...d, categorias: [...(d.categorias?.length ? d.categorias : CATEGORIAS_BASE), v] }));
    setNueva("");
    avisar("ok", `Categoría "${v}" agregada.`);
  };

  const renombrar = () => {
    const { original } = editando;
    const v = norm(editando.valor);
    if (!v || v === original) return setEditando(null);
    if (existe(v, original)) return avisar("error", `Ya existe la categoría "${v}".`);
    const cambiar = (x) => (x.categoria === original ? { ...x, categoria: v } : x);
    persist((d) => ({
      ...d,
      categorias: (d.categorias?.length ? d.categorias : CATEGORIAS_BASE).map((c) => (c === original ? v : c)),
      planes: (d.planes || []).map(cambiar),
      ordenes: (d.ordenes || []).map(cambiar),
    }));
    setEditando(null);
    avisar("ok", `"${original}" ahora se llama "${v}". Se actualizaron los planes y órdenes que la usaban.`);
  };

  const eliminar = (c) => {
    persist((d) => ({ ...d, categorias: (d.categorias?.length ? d.categorias : CATEGORIAS_BASE).filter((x) => x !== c) }));
    avisar("ok", `Categoría "${c}" eliminada.`);
  };

  const visibles = categorias.filter((c) => coincideArticulo(c, q));

  return (
    <div className="mt-3">
      <p className="text-xs mb-3" style={cSlate}>
        Categorías que se asignan a los planes preventivos. Al renombrar una, se actualiza en todos los planes y
        órdenes que la usan. Solo se pueden eliminar las que ningún plan tiene asignadas.
      </p>

      <div className="flex gap-2 mb-2">
        <input value={nueva} onChange={(e) => setNueva(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") agregar(); }}
          placeholder="Nueva categoría (ej. CLIMATIZACIÓN)" className={`${inputCls} flex-1 min-w-0`} style={inputStyle} />
        <button onClick={agregar} disabled={!nueva.trim()}
          className="flex items-center gap-1.5 text-xs font-semibold px-3 py-2 rounded-md text-white shrink-0 disabled:opacity-40"
          style={{ background: COLORS.orange }}>
          <Plus size={13} /> Agregar
        </button>
      </div>

      <div className="flex items-center gap-1.5 border rounded-md px-2.5 bg-white mb-2" style={inputStyle}>
        <Search size={14} color={COLORS.slate} className="shrink-0" />
        <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar categoría…"
          className="flex-1 min-w-0 py-2 text-sm outline-none bg-transparent" style={cChar} />
        {q && <button onClick={() => setQ("")} className="shrink-0 p-0.5" title="Limpiar"><X size={14} color={COLORS.slate} /></button>}
      </div>

      {msg && (
        <div className="text-xs rounded-md p-2.5 mb-2"
          style={{ background: `${msg.tipo === "ok" ? COLORS.verde : COLORS.rojo}15`, color: msg.tipo === "ok" ? COLORS.verde : COLORS.rojo }}>
          {msg.texto}
        </div>
      )}

      <div className="border rounded-md divide-y text-left" style={{ ...cardStyle, borderColor: COLORS.line }}>
        {visibles.map((c) => {
          const nPlanes = usoPlanes(c);
          const nOrdenes = usoOrdenes(c);
          const enEdicion = editando?.original === c;
          return (
            <div key={c} className="flex items-center gap-2 px-3 py-1.5" style={{ borderColor: COLORS.line }}>
              {enEdicion ? (
                <>
                  <input autoFocus value={editando.valor} onChange={(e) => setEditando({ ...editando, valor: e.target.value })}
                    onKeyDown={(e) => { if (e.key === "Enter") renombrar(); if (e.key === "Escape") setEditando(null); }}
                    className="flex-1 min-w-0 border rounded px-2 py-1.5 text-sm outline-none" style={{ borderColor: COLORS.orange }} />
                  <button onClick={renombrar} className="text-xs font-semibold px-2.5 py-1.5 rounded-md text-white shrink-0" style={{ background: COLORS.orange }}>Guardar</button>
                  <button onClick={() => setEditando(null)} className="shrink-0 p-1" title="Cancelar"><X size={15} color={COLORS.slate} /></button>
                </>
              ) : (
                <>
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold break-words" style={cChar}>{c}</p>
                    <p className="text-[10px]" style={cSlate}>
                      {nPlanes ? `${nPlanes} plan(es)` : "Sin planes"}{nOrdenes ? ` · ${nOrdenes} orden(es)` : ""}
                    </p>
                  </div>
                  <button onClick={() => setEditando({ original: c, valor: c })} className="shrink-0 p-1.5" title="Renombrar">
                    <Pencil size={14} color={COLORS.slate} />
                  </button>
                  {nPlanes ? (
                    <span className="shrink-0 p-1.5 opacity-30" title={`En uso por ${nPlanes} plan(es): cámbiala en esos planes antes de eliminarla`}>
                      <Trash2 size={13} color={COLORS.slate} />
                    </span>
                  ) : (
                    <DeleteBtn onConfirm={() => eliminar(c)} />
                  )}
                </>
              )}
            </div>
          );
        })}
        {visibles.length === 0 && <p className="px-3 py-4 text-sm text-center" style={cSlate}>Ninguna categoría coincide con la búsqueda.</p>}
      </div>
      <p className="text-[10px] mt-2" style={cSlate}>{categorias.length} categoría(s).</p>
    </div>
  );
}

function AdminConfiguracion({ data, persist, setPlanModal }) {
  const [sub, setSub] = useState("usuarios");
  const subs = [
    { id: "usuarios", label: "Usuarios", icon: <Users size={14} /> },
    { id: "planes", label: "Planes de mantenimiento", icon: <ClipboardList size={14} /> },
    { id: "categorias", label: "Categorías", icon: <Layers size={14} /> },
    { id: "reinicio", label: "Reiniciar datos", icon: <Trash2 size={14} /> },
  ];

  return (
    <div className="mt-4">
      <div className="flex gap-1 mb-1 overflow-x-auto pb-1">
        {subs.map((t) => (
          <button key={t.id} onClick={() => setSub(t.id)}
            className="flex items-center gap-1.5 px-3 py-2 rounded-md text-xs font-semibold whitespace-nowrap shrink-0"
            style={{
              background: sub === t.id ? `${COLORS.orange}15` : "white",
              color: sub === t.id ? COLORS.orange : COLORS.slate,
              border: `1px solid ${sub === t.id ? COLORS.orange : COLORS.line}`,
            }}>
            {t.icon} {t.label}
          </button>
        ))}
      </div>

      {sub === "usuarios" && <AdminUsuarios data={data} persist={persist} />}
      {sub === "reinicio" && <AdminReinicio data={data} persist={persist} />}
      {sub === "categorias" && <AdminCategorias data={data} persist={persist} />}

      {sub === "planes" && (
        <div className="mt-3">
          <div className="flex items-center justify-between gap-2 mb-3 flex-wrap">
            <p className="text-xs" style={cSlate}>Catálogo de tareas preventivas y dónde aplican.</p>
            <button onClick={() => setPlanModal({})} className="flex items-center gap-1.5 text-xs font-semibold px-3 py-2 rounded-md text-white" style={{ background: COLORS.orange }}>
              <Plus size={13} /> Nuevo plan
            </button>
          </div>
          <div className="space-y-2">
            {data.planes.map((p) => (
              <TarjetaPlan key={p.id} plan={p} sedes={data.sedes}
                onEdit={() => setPlanModal({ plan: p })}
                onDelete={() => persist((data) => ({ ...data, planes: data.planes.filter((x) => x.id !== p.id) }))} />
            ))}
            {data.planes.length === 0 && <Empty>Aún no hay planes. Crea el primero con "Nuevo plan".</Empty>}
          </div>
        </div>
      )}
    </div>
  );
}

/* ============================================================================
   15d. ADMIN · Stock por sede  (bodega de insumos de uso frecuente)
   ========================================================================= */

/* Bodega por sede, en formato de tabla.
   Admin edita; el técnico solo consulta y no ve costos. */

/* ============================================================================
   VISTA · PLAN ANUAL DE MANTENIMIENTO PREVENTIVO
   ========================================================================= */
/* Cifras del plan anual para un conjunto de filas, contadas sobre el año:
   - tareas: cada mes marcado en la tabla (programado o ejecutado), es decir,
     todas las tareas del año. Una ejecución atrasada que cae en un mes sin
     programación propia cubre el mes que tocaba y no suma una tarea extra;
   - ejecutadas: los meses con ✓ y los cumplidos con atraso (↻);
   - cumplimiento: ejecutadas sobre el total de tareas del año. */
function resumenPlanAnual(filas) {
  const tareas = filas.reduce((n, f) => n + new Set([...f.proyectados, ...f.ejecutados.keys()]).size - (f.recuperaciones?.size || 0), 0);
  // Meses con ✓ (sin contar dos veces la ejecución que recuperó un atraso) + meses cumplidos con atraso
  const ejecutadas = filas.reduce((n, f) => n + f.ejecutados.size - (f.recuperaciones?.size || 0)
    + [...(f.atrasos?.values() || [])].filter((a) => a.estado === "atraso").length, 0);
  return {
    tareas, ejecutadas, pendientes: tareas - ejecutadas,
    pct: tareas ? Math.round((ejecutadas / tareas) * 100) : null,
  };
}

const fmtDMY = (iso) => (iso ? iso.split("-").reverse().join("/") : "—");

// Estados de un mes en el plan anual (pantalla y PDF)
const ESTADO_MES_PLAN = {
  prog: { label: "Programado", color: COLORS.orange, icono: "" },
  ejec: { label: "Ejecutado", color: COLORS.verde, icono: "✓" },
  atraso: { label: "Ejecutada con atraso", color: COLORS.ambar, icono: "↻" },
  vencida: { label: "No ejecutada", color: COLORS.rojo, icono: "✕" },
};

function VistaPlanAnual({ data, sedes }) {
  const hoyAnio = new Date().getFullYear();
  const [anio, setAnio] = useState(hoyAnio);
  const [fSede, setFSede] = useState("todas");
  const [cerradas, setCerradas] = useState(() => new Set());
  const [generando, setGenerando] = useState(false);
  const [progreso, setProgreso] = useState("");
  /* Mini visualizador: aparece al pasar el mouse (web) o al tocar (celular)
     un mes ejecutado, un mes programado o el nombre de la tarea. Va en
     posición fija para que el scroll de la tabla no lo recorte. */
  const [pop, setPop] = useState(null);   // { tipo, key, mes, x, y, arriba, fila }
  const [detallePlan, setDetallePlan] = useState(null);   // fila abierta al tocar el nombre de la tarea

  useEffect(() => {
    if (!pop) return;
    const cerrar = () => setPop(null);
    const fuera = (e) => { if (!e.target.closest?.("[data-pop-plan]")) setPop(null); };
    /* En el celular la barra de direcciones aparece y desaparece al tocar y
       eso dispara "resize" aunque la pantalla no cambie de ancho: solo se
       cierra si de verdad cambió el ancho (giro del teléfono, ventana). */
    const ancho = window.innerWidth;
    const alRedimensionar = () => { if (window.innerWidth !== ancho) setPop(null); };
    window.addEventListener("scroll", cerrar, true);
    window.addEventListener("resize", alRedimensionar);
    document.addEventListener("pointerdown", fuera);
    return () => {
      window.removeEventListener("scroll", cerrar, true);
      window.removeEventListener("resize", alRedimensionar);
      document.removeEventListener("pointerdown", fuera);
    };
  }, [pop]);

  /* Tipo del último puntero que tocó una celda. Se toma del pointerdown, que
     todos los navegadores reportan bien; el "click" no sirve para esto
     porque Safari en iPhone puede entregarlo marcado como "mouse" aunque
     venga de un toque, y entonces el toque no abría nada. */
  const ultimoPuntero = useRef("");

  const abrirPop = (e, tipo, f, i = null) => {
    const r = e.currentTarget.getBoundingClientRect();
    const arriba = r.top > 190;   // si no hay espacio arriba, se abre debajo
    setPop({
      tipo, key: f.key, mes: i, fila: f, arriba,
      x: Math.min(Math.max(r.left + r.width / 2, 125), window.innerWidth - 125),
      y: arriba ? r.top - 6 : r.bottom + 6,
    });
  };
  const esAbierto = (tipo, f, i = null) => pop && pop.tipo === tipo && pop.key === f.key && pop.mes === i;
  /* Con mouse se abre al pasar por encima; el clic queda para el tacto y el
     teclado, y alterna abrir/cerrar. */
  const disparadores = (tipo, f, i = null) => ({
    "data-pop-plan": true,
    onPointerDown: (e) => { ultimoPuntero.current = e.pointerType; },
    onPointerEnter: (e) => { if (e.pointerType === "mouse") abrirPop(e, tipo, f, i); },
    onPointerLeave: (e) => { if (e.pointerType === "mouse") setPop(null); },
    onClick: (e) => {
      // Con mouse ya se abrió al pasar por encima; con toque o teclado, alterna
      if (ultimoPuntero.current === "mouse") return;
      ultimoPuntero.current = "";
      if (esAbierto(tipo, f, i)) setPop(null); else abrirPop(e, tipo, f, i);
    },
  });

  const sedeIds = sedes.map((s) => s.id);
  const filas = useMemo(
    () => cronogramaAnual(data, anio, fSede === "todas" ? sedeIds : [fSede]),
    [data, anio, fSede, sedeIds.join(",")]
  );
  // Agrupado por sede, en el orden de las sedes
  const grupos = sedes
    .map((sede) => ({ sede, filas: filas.filter((f) => f.sedeId === sede.id) }))
    .filter((g) => g.filas.length);

  // Cinco años proyectados desde el inicio del servicio (o desde este año)
  const inicioServicio = primerMesConDatos(data, null);
  const anioBase = inicioServicio ? Number(inicioServicio.slice(0, 4)) : hoyAnio;
  const anios = Array.from({ length: 5 }, (_, i) => anioBase + i);

  const tot = resumenPlanAnual(filas);
  const toggleSede = (id) => setCerradas((c) => { const n = new Set(c); n.has(id) ? n.delete(id) : n.add(id); return n; });

  const hacerPDF = async () => {
    setGenerando(true); setProgreso("Preparando…");
    try {
      const nombreSede = fSede === "todas" ? "Todas las sedes" : sedeNombre(data.sedes, fSede);
      const blob = await generarPDF(construirPlanAnualHTML(grupos, anio, nombreSede, data), { onProgreso: setProgreso });
      const nombre = `reporte-plan-anual-${anio}.pdf`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = nombre;
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
      URL.revokeObjectURL(url);
    } catch (e) {
      console.error("[pdf plan anual]", e);
    } finally { setGenerando(false); setProgreso(""); }
  };

  const bd = `1px solid ${COLORS.line}`;
  const tareaW = "clamp(150px, 30vw, 240px)";

  return (
    <div className="mt-4 space-y-3">
      <p className="text-xs" style={cSlate}>
        Proyección del plan preventivo, agrupada por sede. Cada tarea arranca en su fecha de inicio (o en su primera
        ejecución) y se repite según su frecuencia. Pasa el mouse o toca un mes para ver el detalle; toca el nombre de la tarea para ver sus actividades y ejecuciones anteriores.
      </p>

      <div className="flex items-center gap-2 flex-wrap">
        <select value={anio} onChange={(e) => setAnio(Number(e.target.value))}
          className="border rounded-md px-2 py-2 text-sm bg-white" style={inputStyle}>
          {anios.map((a) => <option key={a} value={a}>{a}</option>)}
        </select>
        {sedes.length > 1 && (
          <select value={fSede} onChange={(e) => setFSede(e.target.value)}
            className="border rounded-md px-2 py-2 text-sm bg-white flex-1 min-w-0" style={inputStyle}>
            <option value="todas">Todas las sedes</option>
            {sedes.map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}
          </select>
        )}
        <button onClick={hacerPDF} disabled={generando || !filas.length}
          className="flex items-center gap-1.5 text-xs font-semibold px-3 py-2 rounded-md text-white disabled:opacity-50 shrink-0"
          style={{ background: COLORS.charcoal }}>
          <Download size={13} /> {generando ? (progreso || "Generando…") : "Reporte PDF"}
        </button>
      </div>

      <div className="grid grid-cols-3 gap-3">
        <Stat label="Tareas del año" value={tot.tareas} icon={<ClipboardList size={14} />} color={COLORS.charcoal}
          sub={`total del plan en ${anio}`} />
        <Stat label="Ejecutadas" value={tot.ejecutadas} icon={<CheckCircle2 size={14} />} color={COLORS.verde}
          sub={`${tot.pendientes} por ejecutar`} />
        <Stat label="Cumplimiento" value={tot.pct === null ? "—" : `${tot.pct}%`} icon={<BarChart3 size={14} />}
          color={colorCumpl(tot.pct)}
          sub={tot.pct === null ? "sin tareas este año" : `${tot.ejecutadas} de ${tot.tareas} tareas del año`} />
      </div>

      {grupos.length > 1 && (
        <div className="flex justify-end gap-3">
          <button onClick={() => setCerradas(new Set())} className="text-[11px] font-semibold" style={cOrange}>Desplegar todo</button>
          <button onClick={() => setCerradas(new Set(grupos.map((g) => g.sede.id)))} className="text-[11px] font-semibold" style={cSlate}>Plegar todo</button>
        </div>
      )}

      {grupos.map(({ sede, filas: fs }) => {
        const r = resumenPlanAnual(fs);
        const abierta = !cerradas.has(sede.id);
        return (
          <div key={sede.id} className="border rounded-md overflow-hidden text-left" style={{ ...cardStyle, borderLeft: `3px solid ${COLORS.orange}` }}>
            <button onClick={() => toggleSede(sede.id)} className="w-full flex items-center gap-2 px-3 py-2.5 text-left" style={{ background: COLORS.paper }}>
              {abierta ? <ChevronDown size={15} color={COLORS.charcoal} /> : <ChevronRight size={15} color={COLORS.charcoal} />}
              <Building2 size={14} color={COLORS.orange} className="shrink-0" />
              <span className="text-sm font-bold flex-1 min-w-0" style={cChar}>{sede.nombre}</span>
              <span className="text-[10px] shrink-0 text-right" style={cSlate}>
                {r.tareas} tarea(s) del año · {r.ejecutadas} ejecutada(s)
              </span>
              <Chip color={colorCumpl(r.pct)}>{r.pct === null ? "—" : `${r.pct}%`}</Chip>
            </button>

            {abierta && (
              <div style={{ overflowX: "auto", borderTop: bd }}>
                <table style={{ borderCollapse: "separate", borderSpacing: 0, width: "max-content", minWidth: "100%" }}>
                  <thead>
                    <tr>
                      <th className="sticky left-0 z-20 bg-white text-left px-2 py-1.5"
                        style={{ borderBottom: bd, borderRight: bd, width: tareaW, minWidth: tareaW, maxWidth: tareaW, fontSize: 10, ...cChar }}>
                        Tarea y ubicación
                      </th>
                      {MESES.map((m) => (
                        <th key={m} className="bg-white px-1 py-1.5"
                          style={{ borderBottom: bd, borderRight: bd, minWidth: 34, fontSize: 9, color: COLORS.slate }}>
                          {m.slice(0, 3)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {fs.map((f) => (
                      <tr key={f.key}>
                        <td className="sticky left-0 z-10 bg-white px-2 py-1 align-middle"
                          style={{ borderBottom: bd, borderRight: bd, width: tareaW, minWidth: tareaW, maxWidth: tareaW }}>
                          <button type="button" {...disparadores("tarea", f)}
                            onClick={() => { setPop(null); setDetallePlan(f); }}
                            className="text-left w-full" aria-label={`Ver actividades y ejecuciones de ${f.tarea}`}>
                            <div style={{ fontSize: 10.5, fontWeight: 600, color: COLORS.charcoal, lineHeight: 1.25, wordBreak: "break-word",
                              textDecoration: esAbierto("tarea", f) ? "underline" : "none" }}>{f.tarea}</div>
                            <div style={{ fontSize: 9, color: COLORS.slate }}>{f.lugar} · {f.frecuencia}</div>
                          </button>
                        </td>
                        {MESES.map((m, i) => {
                          /* Estados por mes: Ejecutado (orden cerrada ese mes),
                             Programado (tocaba y el mes aún no termina), y en
                             meses ya pasados que tocaban sin ejecutarse:
                             Ejecutada con atraso (se hizo después) o No
                             ejecutada (no se ha vuelto a hacer). */
                          const toca = f.proyectados.includes(i);
                          const hecho = f.ejecutados.has(i);
                          const atr = !hecho && f.atrasos.get(i);
                          const tipo = hecho ? "ejec" : atr ? atr.estado : "prog";
                          const est = ESTADO_MES_PLAN[tipo];
                          const abierto = esAbierto(tipo, f, i);
                          return (
                            <td key={m} className="text-center"
                              style={{ borderBottom: bd, borderRight: bd, padding: 2 }}>
                              {(hecho || toca) && (
                                <button type="button" {...disparadores(tipo, f, i)}
                                  aria-label={`${est.label} en ${m}: ver detalle`}
                                  style={{
                                    display: "inline-block", width: 18, height: 18, borderRadius: 3, fontSize: 10,
                                    lineHeight: "18px", color: "white", cursor: "pointer",
                                    background: est.color,
                                    boxShadow: abierto ? `0 0 0 2px ${est.color}55` : "none",
                                  }}>
                                  {est.icono}
                                </button>
                              )}
                            </td>
                          );
                        })}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        );
      })}
      {!grupos.length && <Empty>No hay planes preventivos con aplicaciones para este año.</Empty>}

      <div className="flex items-center gap-3 flex-wrap">
        {["prog", "ejec", "atraso", "vencida"].map((k) => [ESTADO_MES_PLAN[k].label, ESTADO_MES_PLAN[k].color]).map(([l, c]) => (
          <span key={l} className="flex items-center gap-1 text-[10px]" style={cSlate}>
            <span className="w-2.5 h-2.5 rounded-sm" style={{ background: c }} />{l}
          </span>
        ))}
      </div>

      {pop && (() => {
        const f = pop.fila;
        const ejec = pop.tipo === "ejec" ? f.ejecutados.get(pop.mes) || [] : [];
        const atr = pop.tipo === "atraso" || pop.tipo === "vencida" ? f.atrasos.get(pop.mes) : null;
        const titulo = pop.tipo === "tarea" ? "Tarea del plan"
          : `${ESTADO_MES_PLAN[pop.tipo].label} · ${MESES[pop.mes]}${pop.tipo === "ejec" ? "" : ` ${anio}`}`;
        const colorTit = { prog: "#F6B593", atraso: "#F2D08A", vencida: "#F2A497" }[pop.tipo] || "#9FD8BC";
        const dato = (k, v) => (
          <p className="text-[11px] leading-snug"><span className="opacity-70">{k}: </span><b>{v}</b></p>
        );
        return (
          <div data-pop-plan role="tooltip"
            className="fixed z-50 rounded-md shadow-lg px-3 py-2 pointer-events-none"
            style={{
              left: pop.x, top: pop.y, transform: `translate(-50%, ${pop.arriba ? "-100%" : "0"})`,
              background: COLORS.charcoal, color: "white", minWidth: 180, maxWidth: 240,
            }}>
            <p className="text-[10px] font-semibold uppercase tracking-wide" style={{ color: colorTit }}>{titulo}</p>
            {ejec.map((x, i) => (
              <p key={i} className="text-xs font-semibold mt-0.5">
                {fmtDMY(x.fecha)}{x.codigo ? <span className="font-normal opacity-70"> · {x.codigo}</span> : null}
              </p>
            ))}
            {atr?.estado === "atraso" && (
              <p className="text-[11px] mt-0.5 leading-snug">
                No se ejecutó en su mes. Se ejecutó el <b>{fmtDMY(atr.fecha)}</b>{atr.codigo ? ` (${atr.codigo})` : ""}
                , y cuenta como cumplida.
              </p>
            )}
            {atr?.estado === "vencida" && (
              <p className="text-[11px] mt-0.5 leading-snug">No se ejecutó en su mes y todavía no se ha vuelto a ejecutar.</p>
            )}
            <p className="text-xs font-semibold mt-0.5 leading-snug">{f.tarea}</p>
            <p className="text-[10px] opacity-70 leading-snug mb-1">{f.lugar} · {sedeNombre(data.sedes, f.sedeId)}</p>
            {pop.tipo !== "ejec" && (
              <>
                {dato("Frecuencia", f.frecuencia)}
                {pop.tipo === "tarea" && f.categoria && dato("Categoría", f.categoria)}
                {!f.inicialRealizada && dato(f.fechaInicial ? "Fecha de inicio" : "Arranque", fmtDMY(f.inicio))}
                {dato("Última ejecución", fmtDMY(f.ultima))}
                {pop.tipo === "tarea" && dato("Próxima", fmtDMY(f.proxima))}
              </>
            )}
          </div>
        );
      })()}

      {detallePlan && (
        <Modal title={detallePlan.tarea} onClose={() => setDetallePlan(null)} wide>
          <DetallePlanAnual fila={detallePlan} data={data} />
        </Modal>
      )}
    </div>
  );
}

/* Ventana del plan anual al tocar una tarea: datos del plan en esa ubicación,
   los pasos del mantenimiento y las ejecuciones anteriores (cada una se
   despliega con lo registrado: checklist, observaciones y fotos). */
function DetallePlanAnual({ fila, data }) {
  const [abierta, setAbierta] = useState(null);
  const plan = (data.planes || []).find((p) => p.id === fila.planId);
  const ejecuciones = (plan ? ordenesDeAplicacion(data, plan, fila.ap) : [])
    .filter((o) => o.estado === "completada")
    .sort((a, b) => (b.fechaCompletada || b.fechaProgramada || "").localeCompare(a.fechaCompletada || a.fechaProgramada || ""));
  const dato = (label, valor) => (
    <div>
      <p className="text-[10px] font-semibold uppercase tracking-wide" style={cSlate}>{label}</p>
      <p className="text-xs" style={cChar}>{valor || "—"}</p>
    </div>
  );

  return (
    <div className="space-y-4 text-left">
      <div className="rounded-md p-3" style={{ background: COLORS.cream }}>
        <p className="text-xs" style={cSlate}>{fila.lugar} · {sedeNombre(data.sedes, fila.sedeId)}</p>
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 mt-2">
          {dato("Frecuencia", fila.frecuencia)}
          {dato("Categoría", fila.categoria)}
          {dato("Última ejecución", fila.ultima ? fmtDMY(fila.ultima) : "")}
          {dato("Próxima", fila.proxima ? fmtDMY(fila.proxima) : "")}
        </div>
      </div>

      <div>
        <p className="text-[11px] font-semibold uppercase tracking-wide mb-2" style={cSlate}>Actividades del mantenimiento</p>
        {(plan?.procedimientoPasos || []).length > 0
          ? <ChecklistEjecucion items={plan.procedimientoPasos} readOnly compacto />
          : <Empty>Este plan no tiene pasos registrados.</Empty>}
      </div>

      <div>
        <p className="text-[11px] font-semibold uppercase tracking-wide mb-2" style={cSlate}>
          Ejecuciones anteriores ({ejecuciones.length + (fila.inicialRealizada ? 1 : 0)})
        </p>
        <div className="space-y-1.5">
          {ejecuciones.map((o) => {
            const abiertaEsta = abierta === o.id;
            return (
              <div key={o.id} className="border rounded-md" style={{ ...cardStyle, borderLeft: `3px solid ${COLORS.verde}` }}>
                <button onClick={() => setAbierta(abiertaEsta ? null : o.id)}
                  className="w-full flex items-center justify-between gap-2 px-2.5 py-2 text-left">
                  <span className="flex items-center gap-2 min-w-0">
                    {abiertaEsta ? <ChevronDown size={13} color={COLORS.slate} /> : <ChevronRight size={13} color={COLORS.slate} />}
                    <span className="text-xs font-semibold" style={cChar}>{fmtDMY(o.fechaCompletada || o.fechaProgramada)}</span>
                    <span className="text-[11px]" style={cSlate}>{o.codigo}</span>
                  </span>
                  <span className="text-[11px] truncate" style={cSlate}>{o.tecnicoId ? usuarioNombre(data.usuarios, o.tecnicoId) : ""}</span>
                </button>
                {abiertaEsta && (
                  <div className="px-2.5 pb-2.5 pt-1 space-y-2.5 border-t" style={bLine}>
                    {(o.checklist || []).length > 0
                      ? <ChecklistEjecucion items={o.checklist} readOnly compacto />
                      : <p className="text-[11px]" style={cSlate}>Sin pasos registrados en esta ejecución.</p>}
                    {o.observaciones && <Field label="Registro de la orden"><RegistroOrden texto={o.observaciones} /></Field>}
                    <FotosEvidencia fotos={fotosDe(o)} readOnly />
                    <AdjuntosPDF item={o} usuarios={data.usuarios} />
                  </div>
                )}
              </div>
            );
          })}
          {fila.inicialRealizada && (
            <div className="border rounded-md px-2.5 py-2 flex items-center justify-between gap-2"
              style={{ ...cardStyle, borderLeft: `3px solid ${COLORS.slate}` }}>
              <span className="text-xs font-semibold" style={cChar}>{fmtDMY(fila.fechaInicial)}</span>
              <span className="text-[11px]" style={cSlate}>Mantenimiento inicial (cargado en el plan)</span>
            </div>
          )}
          {ejecuciones.length === 0 && !fila.inicialRealizada && <Empty>Aún no hay ejecuciones registradas.</Empty>}
        </div>
      </div>
    </div>
  );
}

/* PDF de un servicio (formato provisional): datos de la solicitud, trabajo
   a realizar, detalles, valores (si se muestran costos) y fotos. */
function construirServicioHTML(srv, data, { costos = true } = {}) {
  const esc = (v) => String(v ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const emitido = `${fmtDate(new Date())} ${fmtHora(new Date())}`;
  const novedad = novedadServicio(srv);
  const fotosSrv = listaFotos({ ...srv, tipo: "servicio" });
  const dato = (k, v) => (v ? `<div><span>${esc(k)}</span><b>${esc(v)}</b></div>` : "");
  const bloque = (k, v) => (v ? `<h3>${esc(k)}</h3><p class="txt">${esc(v)}</p>` : "");
  const aprobado = srv.presupuestoAprobado != null && srv.estado !== "por_aprobar" && srv.estado !== "por_definir";

  return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8">
<title>Servicio ${esc(srv.codigo)}</title>
<style>
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:'Helvetica Neue',Arial,sans-serif;color:#35383C;font-size:9pt;line-height:1.4;padding:6px}
.hdr{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #35383C;padding-bottom:8px;margin-bottom:12px}
.hdr h1{font-size:15pt;text-transform:uppercase;letter-spacing:.02em}
.hdr .sub{font-size:9pt;color:#787D85;margin-top:2px}
.marca{text-align:right;font-size:7.5pt;color:#787D85}
.marca b{display:block;font-size:11pt;color:#ED5B23;letter-spacing:.06em}
.marca img{max-height:34px;margin-bottom:3px}
.datos{display:grid;grid-template-columns:1fr 1fr;gap:6px 14px;margin-bottom:12px}
.datos span{display:block;font-size:6.8pt;text-transform:uppercase;letter-spacing:.05em;color:#8D939B}
.datos b{font-size:9pt}
h2{font-size:11pt;border-left:3px solid #ED5B23;padding:3px 8px;background:#FAF8F4;margin:12px 0 6px}
h3{font-size:7pt;text-transform:uppercase;letter-spacing:.05em;color:#8D939B;margin:10px 0 3px}
.txt{white-space:pre-wrap;border:1px solid #E3E0D8;border-radius:2px;padding:6px 8px}
table{width:100%;border-collapse:collapse;margin-top:6px}
th,td{padding:5px 7px;border:1px solid #E3E0D8}
thead th{background:#35383C;color:#fff;font-size:7pt;text-transform:uppercase;text-align:left}
td.v{text-align:right;font-weight:700;width:130px}
tr.tot td{background:#FDEEE7;color:#ED5B23;font-size:10pt}
${REG_CSS}
${FOTOS_CSS}
.pie{margin-top:14px;padding-top:5px;border-top:1px solid #D8D4CB;font-size:6.8pt;color:#8D939B;display:flex;justify-content:space-between}
</style></head><body>
<div class="hdr">
  <div><h1>Orden de servicio</h1><p class="sub">${esc(srv.codigo)} · ${esc(ESTADOS[srv.estado]?.label || srv.estado)}</p></div>
  <div class="marca"><img src="${LOGO_REPORTE}" alt="Innova Schools"><br><b>IndustriaMe</b>Gestión de mantenimiento<br>${esc(emitido)}</div>
</div>
<div class="datos">
  ${dato("Sede", sedeNombre(data.sedes, srv.sedeId))}
  ${dato("Ubicación", ubicacionTexto(data.sedes, srv))}
  ${dato("Solicitó", srv.solicitanteId ? usuarioNombre(data.usuarios, srv.solicitanteId) : "")}
  ${dato("Fecha de solicitud", [srv.fechaReporte || srv.createdAt, srv.horaReporte].filter(Boolean).join(" "))}
  ${dato("Tipo de proveedor", srv.tipoProveedor)}
  ${dato("Proveedor", srv.proveedor)}
  ${dato("Fecha programada", srv.fecha)}
</div>
<h2>${esc(tituloServicio(srv))}</h2>
${bloque("Detalle de novedad", novedad)}
${bloque("Detalle del trabajo", srv.detalle)}
${srv.observaciones ? `<h3>Registro de la orden</h3>${registroHTML(srv.observaciones, esc)}` : ""}
${bloque("Novedades del servicio", srv.resolucion)}
${bloque("Motivo del rechazo", srv.motivoRechazo)}
${costos ? `<h3>Valores</h3>
<table><thead><tr><th>Concepto</th><th style="text-align:right">Valor (USD)</th></tr></thead><tbody>
  <tr><td>Presupuesto estimado</td><td class="v">${esc(money(srv.presupuesto || 0))}</td></tr>
  ${aprobado ? `<tr class="tot"><td>Valor aprobado</td><td class="v">${esc(money(srv.presupuestoAprobado))}</td></tr>` : ""}
</tbody></table>` : ""}
${fotosSrv.length ? `<h3>Registro fotográfico (${fotosSrv.length})</h3>${cuadriculaFotos(fotosSrv)}` : ""}
<div class="pie"><span>Documento generado desde IndustriaMe</span><span>${esc(srv.codigo)}</span></div>
</body></html>`;
}

/* PDF del cronograma del año consultado: una sección por sede. */
/* Ejecuciones cerradas de una fila del plan anual (plan + ubicación) dentro
   del año, de la más antigua a la más reciente. */
function ejecucionesFilaAnio(data, f, anio) {
  return (data.ordenes || []).filter((o) => o.planId === f.planId && o.sedeId === f.sedeId
    && (o.faseId || "") === (f.ap.faseId || "") && (o.activoId || "") === (f.ap.activoId || "")
    && o.estado === "completada" && Number((o.fechaCompletada || o.fechaProgramada || "").slice(0, 4)) === anio)
    .sort((x, y) => (x.fechaCompletada || x.fechaProgramada).localeCompare(y.fechaCompletada || y.fechaProgramada));
}

/* Reporte del plan anual en tres partes:
   1. Cronograma anual por sede (una hoja por sede).
   2. Lista de actividades: título, frecuencia y pasos de cada plan.
   3. Desglose de actividades de mantenimiento: por sede, los pasos de cada
      tarea con lo registrado en cada mes, en la misma tabla que Monitoreo. */
function construirPlanAnualHTML(grupos, anio, nombreSede, data) {
  const esc = (v) => String(v ?? "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));
  const emitido = `${fmtDate(new Date())} ${fmtHora(new Date())}`;
  const todas = grupos.flatMap((g) => g.filas);
  const tot = resumenPlanAnual(todas);
  const pct = (r) => (r.pct === null ? "—" : `${r.pct}%`);
  const cabMeses = MESES.map((m) => `<th class="c">${m.slice(0, 3)}</th>`).join("");
  const cabecera = (titulo, sub) => `<div class="hdr">
    <div><h1>${esc(titulo)}</h1><p class="sub">${esc(sub)}</p></div>
    <div class="marca"><img src="${LOGO_ISE}" alt="IndustriaMe"><br><b>IndustriaMe</b>Gestión de mantenimiento<br>${esc(emitido)}</div>
  </div>`;
  const pie = (txt) => `<div class="pie"><span>IndustriaMe S.A.S. · ${esc(txt)}</span><span>Generado el ${esc(emitido)}</span></div>`;
  const sub = `${anio} · ${nombreSede}`;

  // 1. Cronograma anual por sede
  const cronograma = grupos.map(({ sede, filas }, i) => {
    const r = resumenPlanAnual(filas);
    const cuerpo = filas.map((f) => {
      const celdas = MESES.map((m, k) => {
        if (f.ejecutados.has(k)) return `<td class="c ok">✓</td>`;
        const atr = f.atrasos.get(k);
        if (atr?.estado === "atraso") return `<td class="c atr">↻<br><span class="mini">${atr.fecha.slice(8)}/${atr.fecha.slice(5, 7)}</span></td>`;
        if (atr?.estado === "vencida") return `<td class="c ven">✕</td>`;
        if (f.proyectados.includes(k)) return `<td class="c prog">●</td>`;
        return `<td class="c"></td>`;
      }).join("");
      return `<tr><td><b>${esc(f.tarea)}</b><br><span class="mut">${esc(f.lugar)} · ${esc(f.frecuencia)}</span></td>${celdas}</tr>`;
    }).join("");
    const resumen = i === 0 ? `<div class="res">
      <div><span>Tareas del año</span><b>${tot.tareas}</b><i>total del plan en ${anio}</i></div>
      <div><span>Ejecutadas</span><b style="color:#2E7D5B">${tot.ejecutadas}</b><i>${tot.pendientes} por ejecutar</i></div>
      <div><span>Cumplimiento</span><b style="color:#ED5B23">${pct(tot)}</b><i>${tot.ejecutadas} de ${tot.tareas} tareas del año</i></div>
    </div>` : "";
    return `<section class="pagina">
      ${cabecera("1. Plan anual de mantenimiento", sub)}
      ${resumen}
      <div class="sede"><h2>${esc(sede.nombre)}</h2><span>${r.tareas} tarea(s) del año · ${r.ejecutadas} ejecutada(s) · cumplimiento ${pct(r)}</span></div>
      <table><thead><tr><th class="vh">Tarea y ubicación</th>${cabMeses}</tr></thead><tbody>${cuerpo}</tbody></table>
      <p class="ley">● programado · ✓ ejecutado · ↻ ejecutada con atraso, cuenta como cumplida (con la fecha en que se hizo) · ✕ no ejecutada. Cada tarea arranca en su fecha de inicio (o en su primera ejecución) y se repite según su frecuencia.</p>
      ${pie(`Cronograma anual ${anio} · ${sede.nombre}`)}
    </section>`;
  }).join("");

  // 2. Lista de actividades: un plan una sola vez, aunque aplique en varias sedes
  const planesVistos = new Map();
  todas.forEach((f) => {
    const p = planesVistos.get(f.planId) || { f, sedes: new Set() };
    p.sedes.add(f.sedeId);
    planesVistos.set(f.planId, p);
  });
  const planes = [...planesVistos.values()].sort((x, y) => x.f.tarea.localeCompare(y.f.tarea, "es"));
  const listaFilas = planes.map(({ f, sedes }, i) => {
    const plan = (data.planes || []).find((p) => p.id === f.planId);
    const pasos = (plan?.procedimientoPasos || []).map((p, k) => `<div>${k + 1}. ${esc(String(p.texto || "").replace(/^\s*\d+\s*[.)-]\s*/, ""))}${p.unidad ? ` <span class="mut">(${esc(p.unidad)})</span>` : ""}</div>`).join("");
    return `<tr class="plan"><td class="c">${i + 1}</td><td><b>${esc(f.tarea)}</b>${f.categoria ? ` <span class="mut">· ${esc(f.categoria)}</span>` : ""}</td>
        <td class="c">${esc(f.frecuencia)}</td><td class="c">${sedes.size}</td></tr>
      ${pasos ? `<tr><td></td><td colspan="3" class="pasos">${pasos}</td></tr>` : ""}`;
  }).join("");
  const lista = `<section class="pagina">
    ${cabecera("2. Lista de actividades", sub)}
    <table><thead><tr><th class="c" style="width:26px">#</th><th class="vh">Actividad</th><th class="c" style="width:80px">Frecuencia</th><th class="c" style="width:56px">Sedes</th></tr></thead>
      <tbody>${listaFilas || `<tr><td colspan="4" class="c">Sin planes preventivos para este año.</td></tr>`}</tbody></table>
    ${pie(`Lista de actividades ${anio}`)}
  </section>`;

  /* 3. Desglose: por cada tarea, la fecha de ejecución de cada mes y lo
     registrado en sus pasos (los pasos de solo texto son instrucciones y no
     llevan dato). Si en un mes hubo dos ejecuciones se muestra la última. */
  const valorPaso = (it) => {
    if (it.tipo === "numero") return it.valor === "" || it.valor === undefined ? "" : `<b>${esc(it.valor)}</b>`;
    const et = etiquetaMonitoreo(it.tipo, it.valor);
    return `<span style="color:${et.color};font-weight:700">${esc(et.txt)}</span>`;
  };
  const desglose = grupos.map(({ sede, filas }) => {
    const cuerpo = filas.map((f) => {
      const ejec = ejecucionesFilaAnio(data, f, anio);
      const porMes = new Map();
      ejec.forEach((o) => porMes.set(Number((o.fechaCompletada || o.fechaProgramada).slice(5, 7)) - 1, o));
      const fechas = MESES.map((m, k) => {
        const o = porMes.get(k);
        if (o) { const d = o.fechaCompletada || o.fechaProgramada; return `<td class="c ok">${d.slice(8)}/${d.slice(5, 7)}</td>`; }
        if (f.ejecutados.has(k)) return `<td class="c ok">✓</td>`;   // mantenimiento inicial
        const atr = f.atrasos.get(k);
        if (atr?.estado === "atraso") return `<td class="c atr">↻</td>`;
        if (atr?.estado === "vencida") return `<td class="c ven">✕</td>`;
        if (f.proyectados.includes(k)) return `<td class="c prog">●</td>`;
        return `<td class="c mut">·</td>`;
      }).join("");
      // Pasos en el orden del plan, más los que solo aparezcan en ejecuciones viejas
      const plan = (data.planes || []).find((p) => p.id === f.planId);
      const textos = [];
      [...(plan?.procedimientoPasos || []), ...ejec.flatMap((o) => o.checklist || [])].forEach((it) => {
        if (it.tipo !== "texto" && it.texto && !textos.some((t) => t.texto === it.texto)) textos.push({ texto: it.texto, unidad: it.unidad });
      });
      const pasos = textos.map((t) => {
        const [etq, resto] = partesVariable(t.texto);
        const celdas = MESES.map((m, k) => {
          const it = (porMes.get(k)?.checklist || []).find((x) => x.texto === t.texto);
          return `<td class="c">${it ? valorPaso(it) || `<span class="mut">·</span>` : `<span class="mut">·</span>`}</td>`;
        }).join("");
        return `<tr><td class="v">${etq ? `<b>${esc(etq)}</b> ` : ""}${esc(resto)}${t.unidad ? ` <span class="mut">(${esc(t.unidad)})</span>` : ""}</td>${celdas}</tr>`;
      }).join("");
      return `<tr><td colspan="13" class="grp">${esc(f.tarea)} <span class="mut">· ${esc(f.lugar)} · ${esc(f.frecuencia)}</span></td></tr>
        <tr><td class="v"><i>Fecha de ejecución</i></td>${fechas}</tr>${pasos}`;
    }).join("");
    return `<section class="pagina">
      ${cabecera("3. Desglose de actividades de mantenimiento", sub)}
      <div class="sede"><h2>${esc(sede.nombre)}</h2><span>${filas.length} tarea(s) del plan</span></div>
      <table><thead><tr><th class="vh">Actividad</th>${cabMeses}</tr></thead><tbody>${cuerpo}</tbody></table>
      <p class="ley">Fecha (día/mes) = ejecutado · ● programado sin ejecutar · ↻ ejecutada con atraso · ✕ no ejecutada · ✓ mantenimiento inicial. En cada paso se muestra lo registrado por el técnico en la ejecución de ese mes.</p>
      ${pie(`Desglose de actividades ${anio} · ${sede.nombre}`)}
    </section>`;
  }).join("");

  return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8">
<title>Plan anual de mantenimiento ${anio}</title>
<style>
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:'Helvetica Neue',Arial,sans-serif;color:#35383C;font-size:8pt;line-height:1.35}
.pagina{padding:4px 2px 8px}
.hdr{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #35383C;padding-bottom:7px;margin-bottom:9px}
.hdr h1{font-size:13pt;text-transform:uppercase;letter-spacing:.02em}
.hdr .sub{font-size:8pt;color:#787D85;margin-top:2px}
.marca{text-align:right;font-size:7.5pt;color:#787D85}
.marca b{display:block;font-size:11pt;color:#ED5B23;letter-spacing:.06em}
.marca img{max-height:34px;margin-bottom:3px}
.res{display:flex;gap:10px;margin-bottom:10px}
.res div{border:1px solid #D8D4CB;border-radius:2px;padding:6px 10px;flex:1}
.res span{display:block;font-size:6.8pt;text-transform:uppercase;letter-spacing:.05em;color:#8D939B}
.res b{font-size:14pt}
.res i{display:block;font-style:normal;font-size:6.8pt;color:#8D939B}
.sede{display:flex;justify-content:space-between;align-items:baseline;border-left:3px solid #ED5B23;padding:3px 8px;margin:4px 0 6px;background:#FAF8F4}
.sede h2{font-size:10.5pt}
.sede span{font-size:7pt;color:#787D85}
table{width:100%;border-collapse:collapse;font-size:7.5pt}
th,td{padding:4px 5px;border:1px solid #E3E0D8;vertical-align:middle;line-height:1.45}
thead th{background:#35383C;color:#fff;font-size:6.8pt;text-transform:uppercase}
th.vh{text-align:left;width:38%}
td.v{line-height:1.3}
td.grp{background:#F2EFE9;font-weight:700}
tr.plan td{background:#FAF8F4}
td.pasos{font-size:7pt;color:#55595F;padding-left:10px}
.c{text-align:center}
.ok{background:#E8F3ED;color:#2E7D5B;font-weight:700}
.prog{background:#FDEEE7;color:#ED5B23;font-weight:700}
.atr{background:#FBF1DC;color:#B7791F;font-weight:700}
.ven{background:#FBE5E1;color:#C1442D;font-weight:700}
.mini{font-size:5.5pt;font-weight:400}
.mut{color:#8D939B;font-size:6.8pt;font-weight:400}
.ley{margin-top:8px;font-size:7pt;color:#8D939B}
.pie{margin-top:10px;padding-top:5px;border-top:1px solid #D8D4CB;font-size:6.8pt;color:#8D939B;display:flex;justify-content:space-between}
</style></head><body>
${cronograma || `<section class="pagina">${cabecera("Plan anual de mantenimiento", sub)}<p>Sin planes preventivos para este año.</p></section>`}
${todas.length ? lista + desglose : ""}
</body></html>`;
}

/* Ajusta la altura de un textarea a su contenido, para que el nombre del
   artículo se lea completo en varias líneas en lugar de quedar cortado. */
const ajustarAltura = (el) => {
  if (!el) return;
  el.style.height = "auto";
  // Oculto (vista de celular vs. computador) mide 0: se deja en automático
  if (el.scrollHeight) el.style.height = `${el.scrollHeight}px`;
};
/* Igual que ajustarAltura, pero vuelve a medir cuando cambia el ancho (celular,
   giro de pantalla, tabla que se acomoda): si no, un nombre largo queda cortado. */
const refAltura = (el) => {
  if (!el) return undefined;
  ajustarAltura(el);
  if (typeof ResizeObserver === "undefined") return undefined;
  let ancho = el.clientWidth;
  const ro = new ResizeObserver(() => {
    if (el.clientWidth === ancho) return;
    ancho = el.clientWidth;
    ajustarAltura(el);
  });
  ro.observe(el);
  return () => ro.disconnect();
};

const FILTROS_BODEGA = [
  ["todos", "Todos"],
  ["disponible", "Disponibles"],
  ["bajo", "Bajo mínimo"],
  ["agotado", "Agotados"],
];

/* Clave para juntar un artículo entre sedes: cada sede guarda su propio
   registro, y el mismo artículo se reconoce por el nombre (sin mayúsculas,
   tildes ni espacios de más). */
const claveArticulo = (nombre) => sinTildes(nombre).replace(/\s+/g, " ").trim();

/* SKU del kardex: un código por artículo (MAT-0001…), el mismo en todas las
   sedes. Los registros de un mismo artículo (mismo nombre) comparten el
   código; los que no tienen se completan con el siguiente número libre, en
   orden alfabético. Devuelve el mismo arreglo si no hubo cambios. */
function asignarSkus(stock = []) {
  const porClave = new Map();
  let max = 0;
  stock.forEach((a) => {
    const m = /^MAT-(\d+)$/.exec(a.sku || "");
    if (m) max = Math.max(max, Number(m[1]));
    const k = claveArticulo(a.nombre);
    if (a.sku && !porClave.has(k)) porClave.set(k, a.sku);
  });
  if (stock.every((a) => a.sku && a.sku === porClave.get(claveArticulo(a.nombre)))) return stock;
  [...new Set(stock.map((a) => claveArticulo(a.nombre)))].sort((x, y) => x.localeCompare(y, "es")).forEach((k) => {
    if (!porClave.has(k)) { max += 1; porClave.set(k, `MAT-${String(max).padStart(4, "0")}`); }
  });
  return stock.map((a) => {
    const sku = porClave.get(claveArticulo(a.nombre));
    return a.sku === sku ? a : { ...a, sku };
  });
}

/* Bodega consolidada: una fila por artículo con la cantidad de cada sede en
   su propia columna. Admin edita; el técnico solo consulta y no ve costos. */
/* Pedidos de material de todas las órdenes (preventivas, correctivas y
   servicios) de las sedes dadas, con la orden de la que salen. */
const COLECCION_TIPO = { ordenes: "preventivo", solicitudes: "correctivo", servicios: "servicio" };
function necesidadesDe(data, sedeIds) {
  const filas = [];
  Object.entries(COLECCION_TIPO).forEach(([col, tipo]) => {
    (data[col] || []).forEach((o) => {
      if (sedeIds && !sedeIds.includes(o.sedeId)) return;
      (o.necesidades || []).forEach((n) => filas.push({ n, orden: o, col, tipo }));
    });
  });
  return filas;
}
const textoNecesidad = (n) => `${n.nombre} × ${n.cantidad} ${n.unidad || "u"}`;

/* Valor de referencia por unidad de un material pedido: lo pagado antes por
   el mismo artículo (promedio de compras entregadas o compradas); si no hay,
   el costo del kardex (promedio entre sedes); si es nuevo, el que anote el
   supervisor. Devuelve una función n → { unit, fuente, manual }. */
function referenciasDe(data) {
  const acumular = (m, k, v) => { const g = m.get(k) || { suma: 0, n: 0 }; g.suma += v; g.n += 1; m.set(k, g); };
  const historial = new Map();
  necesidadesDe(data, null).forEach(({ n }) => {
    const cant = Number(n.cantidadComprada ?? n.cantidad) || 0;
    if (!(Number(n.valorCompra) > 0) || !cant || !["comprado", "entregado"].includes(n.estado)) return;
    acumular(historial, claveArticulo(n.nombreBodega || n.nombre), Number(n.valorCompra) / cant);
  });
  const kardex = new Map();
  (data.stock || []).forEach((a) => { if (Number(a.costoUnitario) > 0) acumular(kardex, claveArticulo(a.nombre), Number(a.costoUnitario)); });
  // Sugerido: promedio histórico de compras; si no hay, costo del kardex
  const sugeridoDe = (n) => {
    const k = claveArticulo(n.nombre);
    const h = historial.get(k);
    if (h) return { unit: h.suma / h.n, fuente: `Prom. histórico (${h.n})` };
    const kx = kardex.get(k);
    if (kx) return { unit: kx.suma / kx.n, fuente: "Costo kardex" };
    return { unit: 0, fuente: "" };
  };
  // El precio que anota el supervisor (precio del momento de la compra) manda
  return (n) => {
    const sug = sugeridoDe(n);
    if (Number(n.valorReferencia) > 0) return { unit: Number(n.valorReferencia), fuente: "Precio anotado", manual: true, sugerido: sug };
    return { ...sug, sugerido: sug };
  };
}

/* Valor de los materiales de una orden: lo usado de bodega (consumos) más lo
   destinado a ella que aún no se usa: planificado de bodega, pedido, comprado
   o ya entregado a bodega y todavía sin cargar como usado (comprado/entregado:
   lo pagado; si no, valor de referencia). Al cargarlo como usado pasa a
   "usado" (consumido) y no se cuenta dos veces. */
function valorMaterialesOrden(item, referencia) {
  const usado = costoConsumos(item);
  /* Orden completada: lo que se pidió y no se usó ya no suma (pasa a bodega); solo cuenta lo consumido */
  const pedido = item.estado === "completada" ? 0 : (item.necesidades || [])
    .filter((n) => ["pendiente", "comprado", "por_usar", "entregado"].includes(n.estado) && !n.noRequerido && !n.consumido)
    .reduce((a, n) => a + (["comprado", "entregado"].includes(n.estado) && Number(n.valorCompra) > 0
      ? Number(n.valorCompra)
      : referencia(n).unit * (Number(n.cantidad) || 0)), 0);
  return { usado, pedido, total: usado + pedido };
}

/* Valor de un servicio para planificar: lo aprobado o, si aún no se aprueba,
   lo presupuestado (un servicio rechazado no suma). */
const valorServicioPlan = (s) => (s.estado === "rechazada" ? 0 : Number(s.presupuestoAprobado ?? s.presupuesto) || 0);

/* Valor de una orden: solo sus materiales. Los servicios que nacieron de
   ella (Requiere servicio) se informan aparte y NO se suman: el servicio
   puede rechazarse o cancelarse, pero la orden sí generó actividad.
   Ej.: SOL-0307 vale $2.00 y SRV-0007 aparte $546.00. */
function valorOrden(item, referencia, servicios = []) {
  const m = valorMaterialesOrden(item, referencia);
  const suyos = [...new Map(servicios.filter((s) => s.origenId === item.id || (item.servicioId && s.id === item.servicioId)).map((s) => [s.id, s])).values()];
  return { ...m, servicio: suyos.reduce((a, s) => a + valorServicioPlan(s), 0), servicios: suyos.map((s) => s.codigo).filter(Boolean) };
}

// Encabezado de tabla que ordena al hacer clic (▲/▼)
function ThOrden({ col, label, orden, setOrden, className = "" }) {
  return (
    <th className={`px-2 py-1.5 text-[10px] font-semibold uppercase tracking-wide text-left whitespace-nowrap ${className}`} style={cSlate}>
      <button type="button" onClick={() => setOrden((o) => ({ col, asc: o.col === col ? !o.asc : true }))}
        className="inline-flex items-center gap-0.5 uppercase" style={orden.col === col ? cChar : cSlate}>
        {label}{orden.col === col ? (orden.asc ? " ▲" : " ▼") : ""}
      </button>
    </th>
  );
}
const FILTRO_TH = "w-full border rounded px-1.5 py-1 text-[11px] font-normal normal-case tracking-normal bg-white";
// Ordena filas según { col, asc } con una función de clave por columna
const ordenarPor = (filas, claves, orden) => {
  const k = claves[orden.col];
  if (!k) return filas;
  return filas.slice().sort((a, b) => {
    const va = k(a); const vb = k(b);
    const r = typeof va === "number" && typeof vb === "number" ? va - vb : String(va).localeCompare(String(vb), "es");
    return orden.asc ? r : -r;
  });
};
// Códigos de orden con su botón de detalle (una línea por orden)
function OrdenesLigadas({ filas }) {
  const vistas = new Map();
  filas.forEach((r) => {
    const v = vistas.get(r.orden.id) || { r, cant: 0, n: 0 };
    v.cant += Number(r.n.cantidad) || 0; v.n += 1;
    vistas.set(r.orden.id, v);
  });
  const varias = vistas.size > 1;
  return (
    <span className="flex flex-col gap-0.5">
      {[...vistas.values()].map(({ r, cant }) => (
        <span key={r.orden.id} className="inline-flex items-center gap-1.5 whitespace-nowrap">
          <span className="font-bold" style={cOrange}>{r.orden.codigo || "—"}</span>
          {varias && <span className="text-[10px]" style={cSlate}>({cant})</span>}
          <BotonDetalle item={{ ...r.orden, tipo: r.tipo, tarea: r.orden.tarea || r.orden.descripcion || tituloServicio(r.orden), fechaProgramada: r.orden.fechaProgramada || r.orden.fecha }} size={12} />
        </span>
      ))}
    </span>
  );
}

/* Datos al marcar un pedido. Comprado: cantidad y valor de la compra.
   Entregado: a qué artículo de la bodega de la sede ingresa (uno parecido
   que ya exista o uno nuevo con el nombre corregido), cantidad y valor. */
function FormNecesidad({ r, modo, stockSede, sede, valorSugerido, onConfirm, onCancel }) {
  const n = r.n;
  const sugerido = (n.stockId && stockSede.find((a) => a.id === n.stockId))
    || stockSede.find((a) => claveArticulo(a.nombre) === claveArticulo(n.nombre));
  const [cantidad, setCantidad] = useState(String(n.cantidadComprada ?? n.cantidad ?? 1));
  const [valor, setValor] = useState(n.valorCompra ? String(n.valorCompra) : valorSugerido > 0 ? String(Math.round(valorSugerido * 100) / 100) : "");
  const [sel, setSel] = useState(sugerido?.id || "");
  const [nombre, setNombre] = useState(n.nombre || "");
  const [unidad, setUnidad] = useState(n.unidad || "u");
  const art = stockSede.find((a) => a.id === sel);
  const q = cantNum(cantidad);
  const v = cantNum(valor);
  const entrega = modo === "entregado";
  const valido = q > 0 && (!entrega || art || nombre.trim());
  const confirmar = () => {
    const extra = { cantidadComprada: q, ...(v > 0 ? { valorCompra: v } : {}) };
    if (!entrega) return onConfirm(extra, null);
    onConfirm(extra, art
      ? { stockId: art.id, nombre: art.nombre, unidad: art.unidad, cantidad: q, valor: v }
      : { nombre: nombre.trim(), unidad: unidad.trim() || "u", cantidad: q, valor: v });
  };
  const lbl = "text-[10px] font-semibold uppercase tracking-wide block mb-0.5";
  return (
    <div className="mt-2 rounded-md p-2.5 space-y-2" style={{ background: COLORS.cream }}>
      <p className="text-xs font-semibold" style={cChar}>{entrega ? "Entregar e ingresar a bodega" : "Registrar compra"}</p>
      {entrega && (
        <div>
          <span className={lbl} style={cSlate}>Artículo de bodega ({sede})</span>
          <SelectorArticulo articulos={stockSede} value={sel}
            textoBoton="Elegir un artículo parecido o escribir el nombre…"
            onChange={(id) => setSel(id)}
            onNuevo={(nm) => { setSel(""); setNombre(nm); }} />
          {art ? (
            <p className="text-[10px] mt-1" style={cSlate}>
              Se suma a “{art.nombre}” (hay {art.cantidad} {art.unidad}).{" "}
              <button type="button" onClick={() => setSel("")} className="font-semibold" style={cOrange}>Crear como artículo nuevo</button>
            </p>
          ) : (
            <div className="flex gap-1.5 mt-1.5">
              <input value={nombre} onChange={(e) => setNombre(e.target.value)} placeholder="Nombre en bodega"
                className="flex-1 min-w-0 border rounded-md px-2 py-1.5 text-xs bg-white" style={inputStyle} />
              <input value={unidad} onChange={(e) => setUnidad(e.target.value)} placeholder="u"
                className="w-16 border rounded-md px-2 py-1.5 text-xs bg-white" style={inputStyle} />
            </div>
          )}
          {!art && <p className="text-[10px] mt-1" style={cSlate}>Se creará como artículo nuevo en la bodega de la sede.</p>}
        </div>
      )}
      <div className="grid grid-cols-2 gap-2">
        <label>
          <span className={lbl} style={cSlate}>Cantidad ({art?.unidad || unidad || "u"})</span>
          <input type="text" inputMode="decimal" value={cantidad} onChange={(e) => setCantidad(e.target.value.replace(/[^0-9.,]/g, ""))}
            className="w-full border rounded-md px-2 py-1.5 text-xs bg-white" style={inputStyle} />
        </label>
        <label>
          <span className={lbl} style={cSlate}>Valor total de compra (USD)</span>
          <input type="text" inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value.replace(/[^0-9.,]/g, ""))}
            placeholder="0.00" className="w-full border rounded-md px-2 py-1.5 text-xs bg-white" style={inputStyle} />
        </label>
      </div>
      {v > 0 && q > 0 && <p className="text-[10px]" style={cSlate}>{money(v / q)} por {art?.unidad || unidad || "u"}</p>}
      <div className="flex gap-1.5">
        <button type="button" onClick={onCancel} className="flex-1 py-1.5 rounded-md text-[11px] font-semibold border bg-white"
          style={{ borderColor: COLORS.line, color: COLORS.charcoal }}>Cancelar</button>
        <button type="button" onClick={confirmar} disabled={!valido}
          className="flex-1 py-1.5 rounded-md text-[11px] font-semibold text-white disabled:opacity-40"
          style={{ background: entrega ? COLORS.verde : "#3B6EA5" }}>
          {entrega ? "Entregar e ingresar a bodega" : "Marcar comprado"}
        </button>
      </div>
    </div>
  );
}

/* Bodega → Pendientes de compra: lo que los técnicos pidieron al registrar
   "Requiere material". El supervisor lo marca Comprado → Entregado (o lo
   cancela); cada cambio queda en el registro de la orden y le llega al
   técnico asignado como notificación. Un mismo material pedido en varias
   órdenes de la misma sede se muestra en una sola fila, con sus órdenes. */
function PendientesCompra({ data, persist, sedes, editable, user }) {
  const sedeIds = sedes.map((s) => s.id);
  const [fEstado, setFEstado] = useState("abiertos");
  const [fSede, setFSede] = useState("todas");
  const [q, setQ] = useState("");
  const [fOrden, setFOrden] = useState("");
  // Lo destinado de la bodega (por usar / usado) no es una compra
  const todas = necesidadesDe(data, sedeIds).filter((r) => !["por_usar", "usado"].includes(r.n.estado));
  const mes = fmtDate(new Date()).slice(0, 7);
  const delMes = todas.filter((r) => (r.n.fecha || "").startsWith(mes));
  const cuenta = (xs, e) => xs.filter((r) => r.n.estado === e).length;
  const costoDe = (r) => {
    const art = r.n.stockId && (data.stock || []).find((x) => x.id === r.n.stockId);
    return art ? (Number(art.costoUnitario) || 0) * (Number(r.n.cantidad) || 0) : 0;
  };
  const valorPend = todas.filter((r) => r.n.estado === "pendiente").reduce((a, r) => a + costoDe(r), 0);

  const [form, setForm] = useState(null);   // { g, modo: "comprado" | "entregado" }
  const [orden, setOrden] = useState({ col: "estado", asc: true });
  const referencia = useMemo(() => referenciasDe(data), [data]);

  /* Agrupa lo abierto (pendiente / comprado) por artículo, unidad, sede y
     estado; lo ya entregado o cancelado queda una fila por pedido. */
  const ORDEN_NEC = ["pendiente", "comprado", "entregado", "cancelado"];
  const mapa = new Map();
  todas.forEach((r) => {
    const abierto = ["pendiente", "comprado"].includes(r.n.estado) && !r.n.noRequerido;
    const k = abierto
      ? `${claveArticulo(r.n.nombre)}|${String(r.n.unidad || "u").toLowerCase()}|${r.orden.sedeId}|${r.n.estado}`
      : `id|${r.n.id}`;
    const g = mapa.get(k) || { key: k, filas: [], abierto };
    g.filas.push(r);
    mapa.set(k, g);
  });
  const grupos = [...mapa.values()].map((g) => {
    const n0 = g.filas[0].n;
    const fechas = g.filas.map((r) => `${r.n.fecha} ${r.n.hora || ""}`).sort();
    const pedidores = [...new Set(g.filas.map((r) => r.n.usuarioId))];
    const cantidad = g.filas.reduce((a, r) => a + (Number(r.n.cantidad) || 0), 0);
    const compra = g.filas.reduce((a, r) => a + (Number(r.n.valorCompra) || 0), 0);
    const ref = referencia(n0);
    // Adicional a comprar (para bodega): no cambia lo pedido en las órdenes
    const extra = g.abierto ? g.filas.reduce((a, r) => a + (Number(r.n.extraCompra) || 0), 0) : 0;
    const aComprar = cantidad + extra;
    return {
      ...g, n: n0, estado: n0.estado, sedeId: g.filas[0].orden.sedeId, cantidad, compra, ref, extra, aComprar,
      unidad: n0.unidad || "u", fecha: fechas[0].trim(), fechaUltima: fechas[fechas.length - 1].trim(), pedidores,
      valorRef: ref.unit * aComprar,
      codigos: g.filas.map((r) => r.orden.codigo || "").join(" "),
    };
  });

  const t = fOrden.trim().toLowerCase();
  const visibles = grupos
    .filter((g) => fSede === "todas" || g.sedeId === fSede)
    .filter((g) => fEstado === "todos" || (fEstado === "abiertos" ? ["pendiente", "comprado"].includes(g.estado) : g.estado === fEstado))
    .filter((g) => coincideArticulo(g.n.nombre, q))
    .filter((g) => !t || g.codigos.toLowerCase().includes(t));
  const filas = ordenarPor(visibles, {
    material: (g) => g.n.nombre.toLowerCase(),
    cantidad: (g) => g.cantidad,
    orden: (g) => g.codigos,
    sede: (g) => sedeNombre(data.sedes, g.sedeId),
    fecha: (g) => g.fecha,
    valor: (g) => g.valorRef,
    estado: (g) => `${ORDEN_NEC.indexOf(g.estado)}${g.fecha}`,
  }, orden);

  // Cambia campos de los pedidos de una fila (fn recibe el pedido y su posición en la fila)
  const editarFila = (g, fn) => {
    const pos = new Map(g.filas.map((r, i) => [r.n.id, i]));
    persist((d) => {
      const out = { ...d };
      new Set(g.filas.map((r) => r.col)).forEach((col) => {
        out[col] = (d[col] || []).map((o) => (!(o.necesidades || []).some((n) => pos.has(n.id)) ? o : {
          ...o, necesidades: o.necesidades.map((n) => (pos.has(n.id) ? fn(n, pos.get(n.id)) : n)),
        }));
      });
      return out;
    });
  };
  // Precio unitario del momento de la compra (vacío: vuelve al sugerido)
  const guardarRef = (g, v) => {
    const valor = Number(String(v).replace(",", ".")) || 0;
    editarFila(g, (n) => ({ ...n, valorReferencia: valor }));
  };
  // Cantidad a comprar: lo pedido más un adicional para bodega (se anota en el primer pedido)
  const guardarCompra = (g, v) => {
    const extra = Math.max(0, (Number(String(v).replace(",", ".")) || 0) - g.cantidad);
    editarFila(g, (n, i) => ({ ...n, extraCompra: i === 0 ? extra : 0 }));
  };

  /* Cambia el estado de todos los pedidos de la fila. La orden no cambia de
     estado: el pedido se ve actualizado en sus materiales. La cantidad y
     el valor de la compra se reparten entre los pedidos según lo que pidió
     cada uno. Al entregar, el material entra una sola vez a la bodega de la
     sede (a un artículo existente o como uno nuevo) y los pedidos quedan
     enlazados a él, para que el técnico lo cargue al finalizar. */
  const cambiar = (g, estado, extra = {}, ingreso = null) => {
    const ahora = new Date();
    const stockId = ingreso ? (ingreso.stockId || uid("stk")) : null;
    const ingresoId = ingreso ? uid("ing") : null;
    const total = g.filas.reduce((a, r) => a + (Number(r.n.cantidad) || 0), 0) || 1;
    const red = (x) => Math.round(x * 100) / 100;
    const reparto = new Map(g.filas.map((r) => {
      const peso = g.filas.length === 1 ? 1 : (Number(r.n.cantidad) || 0) / total;
      const e = {};
      if (extra.cantidadComprada != null) e.cantidadComprada = g.filas.length === 1 ? extra.cantidadComprada : red(extra.cantidadComprada * peso);
      if (extra.valorCompra != null) e.valorCompra = g.filas.length === 1 ? extra.valorCompra : red(extra.valorCompra * peso);
      return [r.n.id, e];
    }));
    const ids = new Set(reparto.keys());
    persist((d) => {
      const out = { ...d };
      new Set(g.filas.map((r) => r.col)).forEach((col) => {
        out[col] = (d[col] || []).map((o) => {
          const mias = (o.necesidades || []).filter((n) => ids.has(n.id));
          if (!mias.length) return o;
          return {
            ...o,
            necesidades: o.necesidades.map((n) => (!ids.has(n.id) ? n : {
              ...n, ...reparto.get(n.id), estado, fechaEstado: fmtDate(ahora), horaEstado: fmtHora(ahora), actualizadoPor: user?.id || "",
              ...(ingreso ? { stockId, nombreBodega: ingreso.nombre, ingresoNuevo: !ingreso.stockId, ingresoId } : {}),
            })),
            // Llegó (o se canceló) lo último que faltaba: la etiqueta avisa que ya se puede seguir
            ...(o.estado === "espera" && o.motivoEspera === "material" && ["entregado", "cancelado"].includes(estado)
              && !o.necesidades.some((n) => !ids.has(n.id) && ["pendiente", "comprado"].includes(n.estado))
              ? { motivoEspera: "material listo" } : {}),
          };
        });
      });
      if (ingreso) {
        const regIng = ingreso.stockId ? (d.stock || []).find((a) => a.id === stockId) : null;
        const antesIng = Number(regIng?.cantidad) || 0;
        out.stockMovPend = [...(d.stockMovPend || []), nuevoMovStock({
          id: `mov:ing:${ingresoId}:${stockId}`, reg: { id: stockId, sedeId: g.sedeId }, tipo: ingreso.stockId ? "ingreso" : "creado",
          delta: ingreso.cantidad, antes: antesIng, despues: antesIng + ingreso.cantidad,
          orden: g.filas.length === 1 ? g.filas[0].orden : null, usuario: user,
          detalle: `Compra · ${[...new Set(g.filas.map((r) => r.orden.codigo || ""))].filter(Boolean).join(", ")}`,
        })];
        out.stock = ingreso.stockId
          ? (d.stock || []).map((a) => {
            if (a.id !== stockId) return a;
            const cant = (Number(a.cantidad) || 0) + ingreso.cantidad;
            // Costo promedio ponderado con lo que ya había
            const costo = ingreso.valor > 0
              ? ((Number(a.cantidad) || 0) * (Number(a.costoUnitario) || 0) + ingreso.valor) / cant
              : Number(a.costoUnitario) || 0;
            return { ...a, cantidad: cant, costoUnitario: red(costo) };
          })
          : asignarSkus([...(d.stock || []), {
            id: stockId, sedeId: g.sedeId, nombre: ingreso.nombre, unidad: ingreso.unidad || "u",
            cantidad: ingreso.cantidad, costoUnitario: ingreso.valor > 0 ? red(ingreso.valor / ingreso.cantidad) : 0, minimo: 0,
            creadoDesde: { codigo: [...new Set(g.filas.map((r) => r.orden.codigo || ""))].filter(Boolean).join(", "), fecha: fmtDate(ahora), usuarioId: user?.id || "" },
          }]);
      }
      return out;
    });
    setForm(null);
  };

  const totalRef = filas.filter((g) => ["pendiente", "comprado"].includes(g.estado))
    .reduce((a, g) => a + (g.estado === "comprado" && g.compra > 0 ? g.compra : g.valorRef), 0);
  const btn = "text-[10px] font-semibold px-1.5 py-0.5 rounded border bg-white whitespace-nowrap";
  const vacio = <th className="px-2 pb-1.5" />;
  const td = "px-2 py-1 align-top";
  const th = (col, label, className) => <ThOrden col={col} label={label} orden={orden} setOrden={setOrden} className={className} />;
  const nCols = editable ? 10 : 7;
  // Datos del pedido que se muestran al comprar/entregar una fila
  const formR = (g) => ({
    n: {
      nombre: g.n.nombre, unidad: g.unidad, cantidad: g.aComprar,
      stockId: g.filas.find((r) => r.n.stockId)?.n.stockId,
      ...(g.filas.every((r) => r.n.cantidadComprada != null) ? { cantidadComprada: g.filas.reduce((a, r) => a + Number(r.n.cantidadComprada), 0) } : {}),
      ...(g.compra > 0 ? { valorCompra: g.compra } : {}),
    },
  });

  return (
    <div className="mt-4">
      <p className="text-xs mb-3" style={cSlate}>
        {editable
          ? "Material que pidieron los técnicos al registrar “Requiere material”. Si el mismo material se pidió en varias órdenes de una sede, sale en una sola fila con todas sus órdenes. Márcalo como comprado y luego entregado: queda en el registro de cada orden y se avisa al técnico."
          : "Material pedido en las órdenes de tus sedes y en qué va la compra."}
      </p>
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mb-3">
        <Stat label="Pendientes de compra" value={cuenta(todas, "pendiente")} icon={<ShoppingCart size={14} />} color={COLORS.orange}
          sub={editable && valorPend > 0 ? `≈ ${money(valorPend)} (kardex)` : "por comprar"} />
        <Stat label="Comprados por entregar" value={cuenta(todas, "comprado")} icon={<Layers size={14} />} color="#3B6EA5" sub="falta entregar al técnico" />
        <Stat label="Pedidos este mes" value={delMes.length} icon={<CalendarDays size={14} />} color={COLORS.charcoal}
          sub={`${cuenta(delMes, "pendiente")} siguen pendientes`} />
        <Stat label="Entregados este mes" value={cuenta(delMes, "entregado")} icon={<CheckCircle2 size={14} />} color={COLORS.verde}
          sub={`${cuenta(delMes, "cancelado")} cancelados`} />
      </div>

      <div className="overflow-x-auto border rounded-md bg-white" style={bLine}>
        <table className="w-full text-xs text-left" style={{ minWidth: editable ? 980 : 720 }}>
          <thead>
            <tr style={{ background: COLORS.cream }}>
              {th("material", "Material")}
              {th("cantidad", "Pedido", "text-right")}
              {editable && <th className="px-2 py-1.5 text-[10px] font-semibold uppercase tracking-wide text-right" style={cSlate}>A comprar</th>}
              <th className="px-2 py-1.5 text-[10px] font-semibold uppercase tracking-wide text-left" style={cSlate}>Unidad</th>
              {th("orden", "Orden")}
              {th("sede", "Sede")}
              {th("fecha", "Pedido")}
              {editable && th("valor", "Valor u. · total", "text-right")}
              {th("estado", "Estado")}
              {editable && <th className="px-2 py-1.5 text-[10px] font-semibold uppercase tracking-wide text-left" style={cSlate}>Acciones</th>}
            </tr>
            <tr style={{ background: COLORS.cream }}>
              <th className="px-2 pb-1.5">
                <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar material…" className={FILTRO_TH} style={inputStyle} />
              </th>
              {vacio}{vacio}
              {editable && vacio}
              <th className="px-2 pb-1.5">
                <input value={fOrden} onChange={(e) => setFOrden(e.target.value)} placeholder="Código…" className={FILTRO_TH} style={inputStyle} />
              </th>
              <th className="px-2 pb-1.5">
                <select value={fSede} onChange={(e) => setFSede(e.target.value)} className={FILTRO_TH} style={inputStyle}>
                  <option value="todas">Todas</option>
                  {sedes.map((x) => <option key={x.id} value={x.id}>{x.nombre}</option>)}
                </select>
              </th>
              {vacio}
              {editable && vacio}
              <th className="px-2 pb-1.5">
                <select value={fEstado} onChange={(e) => setFEstado(e.target.value)} className={FILTRO_TH} style={inputStyle}>
                  <option value="abiertos">Por atender</option>
                  <option value="todos">Todos</option>
                  {ORDEN_NEC.map((e) => <option key={e} value={e}>{ESTADOS_NECESIDAD[e].label}</option>)}
                </select>
              </th>
              {editable && vacio}
            </tr>
          </thead>
          <tbody>
            {filas.length === 0 && (
              <tr><td colSpan={nCols} className="px-2 py-4 text-center" style={cSlate}>
                {todas.length ? "Ningún pedido coincide con el filtro." : "No hay material pedido en las órdenes."}
              </td></tr>
            )}
            {filas.map((g) => {
              const e = ESTADOS_NECESIDAD[g.estado] || ESTADOS_NECESIDAD.pendiente;
              const { ref } = g;
              const kardex = g.filas.some((r) => r.n.stockId || r.n.kardex);
              return (
                <tr key={g.key} style={{ borderTop: `1px solid ${COLORS.line}` }}>
                  <td className={td} style={{ maxWidth: 240 }}>
                    <span className="font-semibold break-words" style={cChar}>{g.n.nombre}</span>
                    <span className="block text-[9px]" style={{ color: kardex ? COLORS.slate : COLORS.orange }}>
                      {kardex ? "Kardex" : "Artículo nuevo"}{g.n.nombreBodega ? ` · en bodega como “${g.n.nombreBodega}”` : ""}
                    </span>
                  </td>
                  <td className={`${td} text-right font-bold whitespace-nowrap`} style={cChar}>{g.cantidad}</td>
                  {editable && (
                    <td className={`${td} text-right whitespace-nowrap`}>
                      {g.estado === "pendiente" && g.abierto ? (
                        <>
                          <CampoVivo type="number" min={g.cantidad} step="any" inputMode="decimal" value={g.aComprar}
                            onCommit={(v) => guardarCompra(g, v)}
                            className="w-14 border rounded px-1.5 py-0.5 text-[11px] text-right bg-white" style={inputStyle} />
                          {g.extra > 0 && <span className="block text-[9px]" style={{ color: "#3B6EA5" }}>+{g.extra} para bodega</span>}
                        </>
                      ) : <span style={cSlate}>{g.filas.every((r) => r.n.cantidadComprada != null) ? g.filas.reduce((a, r) => a + Number(r.n.cantidadComprada), 0) : "—"}</span>}
                    </td>
                  )}
                  <td className={`${td} whitespace-nowrap`} style={cSlate}>{g.unidad}</td>
                  <td className={td}><OrdenesLigadas filas={g.filas} /></td>
                  <td className={`${td} whitespace-nowrap`} style={cChar}>{sedeNombre(data.sedes, g.sedeId)}</td>
                  <td className={`${td} whitespace-nowrap`} style={cSlate}>
                    {g.fecha.split(" ")[0]}{g.filas.length > 1 && g.fechaUltima.split(" ")[0] !== g.fecha.split(" ")[0] ? ` – ${g.fechaUltima.split(" ")[0]}` : ""}
                    <span className="block text-[9px]">{g.pedidores.map((id) => usuarioNombre(data.usuarios, id).split(" ")[0]).join(", ")}</span>
                  </td>
                  {editable && (
                    <td className={`${td} text-right whitespace-nowrap`}>
                      {g.estado === "pendiente" && g.abierto ? (
                        <span className="inline-flex items-center gap-1 justify-end">
                          <span className="text-[10px]" style={cSlate}>$</span>
                          <CampoVivo type="number" min="0" step="0.01" inputMode="decimal"
                            value={Number(g.n.valorReferencia) > 0 ? g.n.valorReferencia : ""}
                            placeholder={ref.sugerido?.unit > 0 ? String(Math.round(ref.sugerido.unit * 100) / 100) : "c/u"}
                            onCommit={(v) => guardarRef(g, v)}
                            className="w-16 border rounded px-1.5 py-0.5 text-[11px] text-right bg-white" style={inputStyle} />
                        </span>
                      ) : ref.unit > 0 ? (
                        <span className="text-[11px]" style={cChar}>{money(ref.unit)} c/u</span>
                      ) : <span style={cSlate}>—</span>}
                      {ref.unit > 0 && <span className="block text-[10px] font-bold" style={cOrange}>{money(g.valorRef)}</span>}
                      <span className="block text-[9px]" style={cSlate}>
                        {ref.manual && ref.sugerido?.unit > 0 ? `Sugerido ${money(ref.sugerido.unit)}` : ref.fuente || (g.abierto ? "Anota un valor" : "")}
                      </span>
                    </td>
                  )}
                  <td className={td}>
                    <Chip color={e.color}>{e.label}</Chip>
                    {g.n.noRequerido && <span className="block text-[9px] mt-0.5" style={cSlate}>{g.estado === "cancelado" ? "Anulado por la orden" : "Anulado · pasa a bodega"}</span>}
                    {editable && g.compra > 0 && <span className="block text-[9px] mt-0.5" style={cSlate}>Compra {money(g.compra)}</span>}
                    {g.n.fechaEstado && g.estado !== "pendiente" && <span className="block text-[9px]" style={cSlate}>{g.n.fechaEstado}</span>}
                  </td>
                  {editable && (
                    <td className={td}>
                      {g.abierto && (
                        <div className="flex gap-1">
                          {g.estado === "pendiente" && (
                            <button onClick={() => setForm({ g, modo: "comprado" })} className={btn} style={{ borderColor: "#3B6EA5", color: "#3B6EA5" }}>Comprado</button>
                          )}
                          <button onClick={() => setForm({ g, modo: "entregado" })} className={btn} style={{ borderColor: COLORS.verde, color: COLORS.verde }}>Entregado</button>
                          <button onClick={() => cambiar(g, "cancelado")} className={btn} style={{ borderColor: COLORS.line, color: COLORS.slate }}>Cancelar</button>
                        </div>
                      )}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
          {editable && filas.length > 0 && (
            <tfoot>
              <tr style={{ borderTop: `2px solid ${COLORS.line}`, background: COLORS.cream }}>
                <td colSpan={7} className="px-2 py-1.5 text-[11px] font-semibold" style={cChar}>
                  {filas.length} fila(s) · {filas.reduce((a, g) => a + g.filas.length, 0)} pedido(s)
                </td>
                <td className="px-2 py-1.5 text-right whitespace-nowrap">
                  <span className="font-bold" style={cOrange}>{money(totalRef)}</span>
                  <span className="block text-[9px]" style={cSlate}>por comprar o entregar</span>
                </td>
                <td colSpan={2} />
              </tr>
            </tfoot>
          )}
        </table>
      </div>

      {editable && form && (
        <Modal title={`${form.modo === "entregado" ? "Entregar" : "Comprar"} · ${form.g.n.nombre}`} onClose={() => setForm(null)}>
          {form.g.filas.length > 1 && (
            <p className="text-[11px] mb-1" style={cSlate}>
              Pedido en {new Set(form.g.filas.map((r) => r.orden.id)).size} órdenes ({[...new Set(form.g.filas.map((r) => r.orden.codigo))].join(", ")}).
              La cantidad y el valor se reparten entre ellas según lo que pidió cada una.
            </p>
          )}
          <FormNecesidad r={formR(form.g)} modo={form.modo} sede={sedeNombre(data.sedes, form.g.sedeId)}
            stockSede={(data.stock || []).filter((a) => a.sedeId === form.g.sedeId)}
            valorSugerido={form.g.valorRef}
            onCancel={() => setForm(null)}
            onConfirm={(extra, ingreso) => cambiar(form.g, form.modo, extra, ingreso)} />
        </Modal>
      )}
    </div>
  );
}

/* Bodega → Ingresos: lo que entró a bodega desde Pendientes de compra.
   Una fila por ingreso (una compra conjunta de varias órdenes es un solo
   ingreso). Dice si se creó un artículo nuevo o se sumó a uno existente. */
function IngresosBodega({ data, sedes, editable }) {
  const [q, setQ] = useState("");
  const [fSku, setFSku] = useState("");
  const [fSede, setFSede] = useState("todas");
  const [fTipo, setFTipo] = useState("todos");
  const [fMes, setFMes] = useState("todos");
  const [fOrden, setFOrden] = useState("");
  const [orden, setOrden] = useState({ col: "fecha", asc: false });

  const mapa = new Map();
  necesidadesDe(data, sedes.map((s) => s.id))
    .filter((r) => r.n.estado === "entregado" && r.n.nombreBodega)
    .forEach((r) => {
      const k = r.n.ingresoId || r.n.id;
      const g = mapa.get(k) || { key: k, filas: [] };
      g.filas.push(r);
      mapa.set(k, g);
    });
  const ingresos = [...mapa.values()].map((g) => {
    const n = g.filas[0].n;
    const art = n.stockId && (data.stock || []).find((a) => a.id === n.stockId);
    return {
      ...g, n, sedeId: g.filas[0].orden.sedeId,
      fecha: `${n.fechaEstado || ""} ${n.horaEstado || ""}`.trim(),
      sku: art?.sku || "", articulo: n.nombreBodega, unidad: art?.unidad || n.unidad || "u",
      cantidad: g.filas.reduce((a, r) => a + (Number(r.n.cantidadComprada ?? r.n.cantidad) || 0), 0),
      valor: g.filas.reduce((a, r) => a + (Number(r.n.valorCompra) || 0), 0),
      pedidoComo: [...new Set(g.filas.map((r) => r.n.nombre))].filter((x) => claveArticulo(x) !== claveArticulo(n.nombreBodega)),
      pedidores: [...new Set(g.filas.map((r) => r.n.usuarioId))],
      codigos: g.filas.map((r) => r.orden.codigo || "").join(" "),
      tipo: n.ingresoNuevo ? "nuevo" : "sumado",
    };
  });
  const meses = [...new Set(ingresos.map((x) => x.fecha.slice(0, 7)).filter(Boolean))].sort().reverse();
  const tO = fOrden.trim().toLowerCase();
  const tS = fSku.trim().toLowerCase();
  const filas = ordenarPor(ingresos
    .filter((x) => fSede === "todas" || x.sedeId === fSede)
    .filter((x) => fTipo === "todos" || x.tipo === fTipo)
    .filter((x) => fMes === "todos" || x.fecha.startsWith(fMes))
    .filter((x) => !tS || x.sku.toLowerCase().includes(tS))
    .filter((x) => !tO || x.codigos.toLowerCase().includes(tO))
    .filter((x) => coincideArticulo(`${x.articulo} ${x.pedidoComo.join(" ")}`, q)), {
    fecha: (x) => x.fecha,
    sku: (x) => x.sku || "~",
    articulo: (x) => x.articulo.toLowerCase(),
    cantidad: (x) => x.cantidad,
    valor: (x) => x.valor,
    sede: (x) => sedeNombre(data.sedes, x.sedeId),
    orden: (x) => x.codigos,
    tipo: (x) => x.tipo,
  }, orden);

  const td = "px-2 py-1 align-top";
  const th = (col, label, className) => <ThOrden col={col} label={label} orden={orden} setOrden={setOrden} className={className} />;
  const thPlano = (label) => <th className="px-2 py-1.5 text-[10px] font-semibold uppercase tracking-wide text-left whitespace-nowrap" style={cSlate}>{label}</th>;
  const vacio = <th className="px-2 pb-1.5" />;
  const nCols = editable ? 11 : 10;

  return (
    <div className="mt-4">
      <p className="text-xs mb-3" style={cSlate}>Material que ingresó a bodega al marcar “Entregado” un pedido de una orden.</p>
      <div className="overflow-x-auto border rounded-md bg-white" style={bLine}>
        <table className="w-full text-xs text-left" style={{ minWidth: editable ? 1060 : 960 }}>
          <thead>
            <tr style={{ background: COLORS.cream }}>
              {th("fecha", "Fecha")}
              {th("sku", "SKU")}
              {th("articulo", "Artículo")}
              {th("cantidad", "Cant.", "text-right")}
              {thPlano("Unidad")}
              {editable && th("valor", "Valor", "text-right")}
              {th("sede", "Sede")}
              {th("orden", "Orden")}
              {thPlano("Pedido por")}
              {thPlano("Entregado por")}
              {th("tipo", "Tipo")}
            </tr>
            <tr style={{ background: COLORS.cream }}>
              <th className="px-2 pb-1.5">
                <select value={fMes} onChange={(e) => setFMes(e.target.value)} className={FILTRO_TH} style={inputStyle}>
                  <option value="todos">Todas</option>
                  {meses.map((m) => <option key={m} value={m}>{m}</option>)}
                </select>
              </th>
              <th className="px-2 pb-1.5">
                <input value={fSku} onChange={(e) => setFSku(e.target.value)} placeholder="SKU…" className={FILTRO_TH} style={{ ...inputStyle, minWidth: 70 }} />
              </th>
              <th className="px-2 pb-1.5">
                <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar artículo…" className={FILTRO_TH} style={inputStyle} />
              </th>
              {vacio}{vacio}
              {editable && vacio}
              <th className="px-2 pb-1.5">
                <select value={fSede} onChange={(e) => setFSede(e.target.value)} className={FILTRO_TH} style={inputStyle}>
                  <option value="todas">Todas</option>
                  {sedes.map((x) => <option key={x.id} value={x.id}>{x.nombre}</option>)}
                </select>
              </th>
              <th className="px-2 pb-1.5">
                <input value={fOrden} onChange={(e) => setFOrden(e.target.value)} placeholder="Código…" className={FILTRO_TH} style={{ ...inputStyle, minWidth: 70 }} />
              </th>
              {vacio}{vacio}
              <th className="px-2 pb-1.5">
                <select value={fTipo} onChange={(e) => setFTipo(e.target.value)} className={FILTRO_TH} style={inputStyle}>
                  <option value="todos">Todos</option>
                  <option value="nuevo">Artículo nuevo</option>
                  <option value="sumado">Sumado a existente</option>
                </select>
              </th>
            </tr>
          </thead>
          <tbody>
            {filas.length === 0 && (
              <tr><td colSpan={nCols} className="px-2 py-4 text-center" style={cSlate}>
                {ingresos.length ? "Ningún ingreso coincide con el filtro." : "Todavía no hay ingresos por compra."}
              </td></tr>
            )}
            {filas.map((x) => (
              <tr key={x.key} style={{ borderTop: `1px solid ${COLORS.line}` }}>
                <td className={`${td} whitespace-nowrap`} style={cSlate}>{x.fecha}</td>
                <td className={`${td} whitespace-nowrap font-mono text-[10px]`} style={cSlate}>{x.sku || "—"}</td>
                <td className={td} style={{ maxWidth: 240 }}>
                  <span className="font-semibold break-words" style={cChar}>{x.articulo}</span>
                  {x.pedidoComo.length > 0 && <span className="block text-[9px]" style={cSlate}>Pedido como “{x.pedidoComo.join("”, “")}”</span>}
                </td>
                <td className={`${td} text-right font-bold whitespace-nowrap`} style={cChar}>+{x.cantidad}</td>
                <td className={`${td} whitespace-nowrap`} style={cSlate}>{x.unidad}</td>
                {editable && <td className={`${td} text-right whitespace-nowrap font-semibold`} style={x.valor > 0 ? cOrange : cSlate}>{x.valor > 0 ? money(x.valor) : "—"}</td>}
                <td className={`${td} whitespace-nowrap`} style={cChar}>{sedeNombre(data.sedes, x.sedeId)}</td>
                <td className={td}><OrdenesLigadas filas={x.filas} /></td>
                <td className={`${td} whitespace-nowrap`} style={cSlate}>{x.pedidores.map((id) => usuarioNombre(data.usuarios, id)).join(", ")}</td>
                <td className={`${td} whitespace-nowrap`} style={cSlate}>{usuarioNombre(data.usuarios, x.n.actualizadoPor)}</td>
                <td className={td}><Chip color={x.tipo === "nuevo" ? "#3B6EA5" : COLORS.verde}>{x.tipo === "nuevo" ? "Nuevo" : "Sumado"}</Chip></td>
              </tr>
            ))}
          </tbody>
          {filas.length > 0 && (
            <tfoot>
              <tr style={{ borderTop: `2px solid ${COLORS.line}`, background: COLORS.cream }}>
                <td colSpan={5} className="px-2 py-1.5 text-[11px] font-semibold" style={cChar}>{filas.length} ingreso(s)</td>
                {editable && <td className="px-2 py-1.5 text-right font-bold whitespace-nowrap" style={cOrange}>{money(filas.reduce((a, x) => a + x.valor, 0))}</td>}
                <td colSpan={5} />
              </tr>
            </tfoot>
          )}
        </table>
      </div>
    </div>
  );
}

/* Bodega: inventario por sede y, aparte, lo que falta comprar. */
function VistaBodega({ data, persist, sedes, editable, user, foco }) {
  const [vista, setVista] = useState(foco?.compras ? "compras" : "inventario");
  const sedeIds = sedes.map((s) => s.id);
  const pendientes = necesidadesDe(data, sedeIds).filter((r) => r.n.estado === "pendiente").length;
  const op = (k, l) => (
    <button onClick={() => setVista(k)} className="flex-1 sm:flex-none text-xs font-semibold px-3 py-1.5 rounded-md flex items-center justify-center gap-1.5"
      style={vista === k ? { background: "white", color: COLORS.charcoal, boxShadow: "0 1px 2px rgba(0,0,0,.08)" } : { color: COLORS.slate }}>
      {l}
    </button>
  );
  return (
    <div>
      <div className="mt-4 inline-flex w-full sm:w-auto gap-1 p-1 rounded-lg" style={{ background: COLORS.cream }}>
        {op("inventario", "Inventario")}
        {op("ingresos", "Ingresos")}
        {op("compras", <>Pendientes de compra{pendientes > 0 && <span className="min-w-4 h-4 px-1 rounded-full text-[9px] font-bold text-white flex items-center justify-center" style={{ background: COLORS.orange }}>{pendientes}</span>}</>)}
      </div>
      {vista === "compras"
        ? <PendientesCompra data={data} persist={persist} sedes={sedes} editable={editable} user={user} />
        : vista === "ingresos" ? <IngresosBodega data={data} sedes={sedes} editable={editable} />
        : <InventarioBodega data={data} persist={persist} sedes={sedes} editable={editable} user={user} />}
    </div>
  );
}

/* Bitácora de un material (Bodega → Inventario): lee de la tabla stock_movimientos, de 10 en 10, y muestra de
   inmediato lo que aún no se confirma en la base (data.stockMovPend). */
const ETIQ_MOV = {
  creado: { label: "Creado", color: "#3B6EA5" },
  ingreso: { label: "Ingreso por compra", color: COLORS.verde },
  consumo: { label: "Consumo", color: COLORS.rojo },
  devolucion: { label: "Devuelto a bodega", color: COLORS.ambar },
  ajuste: { label: "Ajuste", color: COLORS.slate },
};
const PAGINA_MOV = 10;
function BitacoraMaterial({ ids, data, unidad, variasSedes }) {
  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [cargando, setCargando] = useState(true);
  const [sinConexion, setSinConexion] = useState(false);
  const llave = ids.join(",");
  const pendientes = (data.stockMovPend || []).filter((m) => ids.includes(m.stockId));
  const nPend = pendientes.length;
  const cargar = async (desde) => {
    setCargando(true);
    try {
      const r = await getStockMovimientos(ids, PAGINA_MOV, desde);
      setItems((prev) => (desde === 0 ? r.items : [...prev, ...r.items]));
      setTotal(Number(r.total) || 0);
      setSinConexion(false);
    } catch (e) {
      console.error("No se pudieron leer los movimientos", e);
      setSinConexion(true);
    } finally {
      setCargando(false);
    }
  };
  // Al abrir, y de nuevo cuando lo pendiente se confirma en la base (nPend baja)
  useEffect(() => {
    const t = setTimeout(() => cargar(0), 0);
    return () => clearTimeout(t);
  }, [llave, nPend]); // eslint-disable-line react-hooks/exhaustive-deps
  const vistos = new Set(items.map((m) => m.id));
  const lista = [...pendientes.filter((m) => !vistos.has(m.id)), ...items]
    .sort((a, b) => `${b.fecha || ""} ${b.hora || ""}`.localeCompare(`${a.fecha || ""} ${a.hora || ""}`));
  if (!lista.length) {
    return <p className="text-[11px] py-1" style={cSlate}>{cargando ? "Cargando…" : sinConexion ? "No se pudo leer el historial." : "Sin movimientos registrados."}</p>;
  }
  const faltan = Math.max(0, total - items.length);
  return (
    <div className="space-y-1">
      {lista.map((m) => {
        const et = ETIQ_MOV[m.tipo] || ETIQ_MOV.ajuste;
        const conSaldo = m.antes != null && m.despues != null;
        return (
          <div key={m.id} className="flex items-center gap-2 text-[11px] flex-wrap" style={cChar}>
            <span className="w-28 shrink-0" style={cSlate}>{m.fecha ? fmtDMY(m.fecha) : "—"}{m.hora ? ` ${m.hora}` : ""}</span>
            <Chip color={et.color}>{et.label}</Chip>
            <b style={{ color: m.delta < 0 ? COLORS.rojo : COLORS.verde }}>{m.delta > 0 ? "+" : ""}{Number(m.delta)} {unidad}</b>
            {conSaldo && <span style={cSlate}>({Number(m.antes)} → {Number(m.despues)})</span>}
            {m.detalle && <span>{m.detalle}</span>}
            {variasSedes && <span style={cSlate}>· {sedeNombre(data.sedes, m.sedeId)}</span>}
            {m.usuarioId && <span style={cSlate}>· {usuarioNombre(data.usuarios, m.usuarioId)}</span>}
          </div>
        );
      })}
      {faltan > 0 && (
        <button type="button" disabled={cargando} onClick={() => cargar(items.length)} className="text-[11px] font-semibold disabled:opacity-50" style={cOrange}>
          {cargando ? "Cargando…" : `Mostrar más (${faltan} restantes)`}
        </button>
      )}
    </div>
  );
}

function InventarioBodega({ data, persist, sedes, editable, user }) {
  const [fSede, setFSede] = useState("todas");
  const [nuevo, setNuevo] = useState(null);
  const [q, setQ] = useState("");
  const [fEstado, setFEstado] = useState("todos");
  const [fSku, setFSku] = useState("");
  const [orden, setOrden] = useState({ col: "nombre", asc: true });
  const [abiertoMov, setAbiertoMov] = useState(null);   // artículo con la bitácora desplegada

  // Si la sede elegida deja de estar disponible, se vuelve a ver todas
  const sedeIds = sedes.map((s) => s.id);
  if (fSede !== "todas" && !sedeIds.includes(fSede)) setFSede("todas");
  const columnas = fSede === "todas" ? sedes : sedes.filter((s) => s.id === fSede);

  const registros = (data.stock || []).filter((x) => sedeIds.includes(x.sedeId));
  const valorDe = (xs) => xs.reduce((a, x) => a + (Number(x.cantidad) || 0) * (Number(x.costoUnitario) || 0), 0);
  const valorTotal = valorDe(registros);

  // Agrupar los registros de todas las sedes por artículo
  const mapa = new Map();
  registros.forEach((x) => {
    const k = claveArticulo(x.nombre);
    const g = mapa.get(k) || { key: k, porSede: {}, registros: [] };
    g.porSede[x.sedeId] = x;
    g.registros.push(x);
    mapa.set(k, g);
  });
  const articulos = [...mapa.values()].map((g) => {
    // Datos comunes tomados del registro con existencias (o del primero)
    const base = g.registros.find((x) => x.cantidad > 0) || g.registros[0];
    const costos = new Set(g.registros.map((x) => Number(x.costoUnitario) || 0));
    const enColumnas = columnas.map((s) => g.porSede[s.id]).filter(Boolean);
    const cantidad = enColumnas.reduce((a, x) => a + (Number(x.cantidad) || 0), 0);
    const bajo = enColumnas.some((x) => x.cantidad > 0 && x.cantidad <= x.minimo);
    return {
      ...g, nombre: base.nombre, unidad: base.unidad, costoUnitario: Number(base.costoUnitario) || 0, minimo: base.minimo,
      sku: g.registros.find((x) => x.sku)?.sku || "",
      costoVaria: costos.size > 1, enColumnas, cantidad, valor: valorDe(enColumnas),
      estado: cantidad <= 0 ? "agotado" : bajo ? "bajo" : "disponible",
    };
  });

  /* Los artículos sin SKU (los que ya existían, o creados por otra vía)
     reciben su código la primera vez que el supervisor abre la bodega. */
  const faltanSku = editable && (data.stock || []).some((a) => !a.sku);
  useEffect(() => {
    if (faltanSku) persist((d) => { const st = asignarSkus(d.stock || []); return st === d.stock ? d : { ...d, stock: st }; });
  }, [faltanSku]); // eslint-disable-line react-hooks/exhaustive-deps
  // Un mismo SKU en dos artículos distintos (por edición manual)
  const skuRepetido = new Set(articulos.map((a) => a.sku).filter((x, i, arr) => x && arr.indexOf(x) !== i));

  const enAlcance = articulos.filter((a) => a.enColumnas.length > 0);
  const tSku = fSku.trim().toLowerCase();
  const ORDEN_EST = ["agotado", "bajo", "disponible"];
  const visibles = ordenarPor(enAlcance
    .filter((a) => coincideArticulo(a.nombre, q))
    .filter((a) => !tSku || a.sku.toLowerCase().includes(tSku))
    .filter((a) => fEstado === "todos"
      || (fEstado === "disponible" ? a.estado !== "agotado" : a.estado === fEstado))
    .sort((a, b) => a.nombre.localeCompare(b.nombre, "es")), {
    sku: (a) => a.sku || "~",
    nombre: (a) => a.nombre.toLowerCase(),
    costo: (a) => a.costoUnitario,
    cantidad: (a) => a.cantidad,
    valor: (a) => a.valor,
    estado: (a) => `${ORDEN_EST.indexOf(a.estado)}${a.nombre.toLowerCase()}`,
  }, orden);
  const hayFiltro = q.trim() !== "" || tSku !== "" || fEstado !== "todos" || fSede !== "todas";

  const setRegistros = (ids, patch) => persist((data) => ({ ...data, stock: data.stock.map((x) => (ids.includes(x.id) ? { ...x, ...patch } : x)) }));
  const ids = (a) => a.registros.map((x) => x.id);
  // Cantidad de una sede: si el artículo aún no existe allí, se crea con los datos comunes
  const setCantidad = (a, sedeId, v) => {
    const cantidad = Number(v) || 0;
    const reg = a.porSede[sedeId];
    if (reg) {
      if (cantidad === Number(reg.cantidad)) return;
      const idMov = uid("mov"), antes = Number(reg.cantidad) || 0;
      return persist((data) => conMovStock({ ...data, stock: data.stock.map((x) => (x.id === reg.id ? { ...x, cantidad } : x)) },
        [nuevoMovStock({ id: idMov, reg, tipo: "ajuste", delta: cantidad - antes, antes, despues: cantidad, usuario: user, detalle: "Ajuste manual en Bodega" })]));
    }
    if (!cantidad) return;
    const idNuevo = uid("stk"), idMov = uid("mov");
    persist((data) => conMovStock({ ...data, stock: asignarSkus([...(data.stock || []), {
      id: idNuevo, sedeId, nombre: a.nombre, unidad: a.unidad, cantidad, costoUnitario: a.costoUnitario, minimo: a.minimo || 0, sku: a.sku || "",
    }]) }, [nuevoMovStock({ id: idMov, reg: { id: idNuevo, sedeId }, tipo: "creado", delta: cantidad, antes: 0, despues: cantidad, usuario: user, detalle: "Creado en Bodega" })]));
  };
  // Borrar: con una sede filtrada solo se quita de esa sede; si no, de todas
  const borrar = (a) => {
    const quitar = a.enColumnas.map((x) => x.id);
    persist((data) => ({ ...data, stock: data.stock.filter((y) => !quitar.includes(y.id)) }));
  };

  const th = (col, label, className) => <ThOrden col={col} label={label} orden={orden} setOrden={setOrden} className={className} />;
  const thPlano = "px-2 py-1.5 text-[10px] font-semibold uppercase tracking-wide text-left whitespace-nowrap";
  const vacioTh = <th className="px-2 pb-1.5" />;
  const td = "px-2 py-1 text-xs align-middle";
  const cellInput = "w-full border rounded px-1.5 py-0.5 text-xs outline-none bg-white";

  const META_ESTADO = {
    agotado: { color: COLORS.rojo, label: "Agotado" },
    bajo: { color: COLORS.ambar, label: "Bajo mínimo" },
    disponible: { color: COLORS.verde, label: "Disponible" },
  };
  const colorCant = (x) => (!x ? COLORS.slate : x.cantidad <= 0 ? COLORS.rojo : x.cantidad <= x.minimo ? COLORS.ambar : COLORS.charcoal);

  // Nombre: en edición es un textarea que crece con el texto; si no, texto que salta de línea
  const campoNombre = (a) => editable ? (
    <CampoVivo as="textarea" rows={1} value={a.nombre} onCommit={(v) => v.trim() && setRegistros(ids(a), { nombre: v.trim() })}
      ref={refAltura} onInput={(e) => ajustarAltura(e.target)}
      className={`${cellInput} resize-none overflow-hidden leading-snug font-semibold`} style={{ ...bLine, ...cChar, fieldSizing: "content" }} />
  ) : (
    <span className="break-words font-semibold" style={cChar}>{a.nombre}</span>
  );
  const campoSku = (a) => (
    <span className="flex flex-col items-start gap-0.5">
      {editable ? (
        <CampoVivo value={a.sku} onCommit={(v) => v.trim() && setRegistros(ids(a), { sku: v.trim().toUpperCase() })}
          className="border rounded px-1 py-0.5 text-[10px] font-mono bg-white" style={{ borderColor: COLORS.line, ...cSlate, width: 72 }} />
      ) : <span className="text-[10px] font-mono whitespace-nowrap" style={cSlate}>{a.sku || "—"}</span>}
      {skuRepetido.has(a.sku) && <Chip color={COLORS.rojo}>SKU repetido</Chip>}
    </span>
  );
  // Artículos que nacieron de una compra pedida en una orden
  const chipOrigen = (a) => {
    const o = a.registros.find((x) => x.creadoDesde)?.creadoDesde;
    return o ? <span className="block mt-0.5"><Chip color="#3B6EA5">Creado por compra · {o.codigo} · {o.fecha}</Chip></span> : null;
  };
  const campoUnidad = (a, w) => editable ? (
    <CampoVivo value={a.unidad} onCommit={(v) => setRegistros(ids(a), { unidad: v })}
      className={cellInput} style={{ borderColor: COLORS.line, width: w }} />
  ) : <span style={cSlate}>{a.unidad}</span>;
  const campoCosto = (a, w) => (
    <div>
      <CampoVivo type="number" min="0" step="0.01" inputMode="decimal" value={a.costoUnitario}
        onCommit={(v) => setRegistros(ids(a), { costoUnitario: Number(v) || 0 })}
        className={cellInput} style={{ borderColor: COLORS.line, width: w }} />
      {a.costoVaria && <p className="text-[9px] mt-0.5" style={{ color: COLORS.ambar }} title="Cada sede tiene un costo distinto; al editarlo se iguala en todas">varía por sede</p>}
    </div>
  );
  const campoCantidad = (a, s, w) => {
    const x = a.porSede[s.id];
    if (!editable) return <span style={{ color: colorCant(x), fontWeight: 700 }}>{x ? x.cantidad : "—"}</span>;
    return (
      <CampoVivo type="number" min="0" inputMode="decimal" value={x ? x.cantidad : ""} placeholder="—"
        onCommit={(v) => setCantidad(a, s.id, v)}
        className={cellInput} style={{ borderColor: COLORS.line, width: w, color: colorCant(x), fontWeight: 700 }} />
    );
  };
  const vacio = enAlcance.length === 0
    ? (fSede === "todas" ? "Aún no hay artículos en bodega." : "Esta sede aún no tiene artículos en bodega.")
    : "Ningún artículo coincide con la búsqueda.";
  const nCols = 5 + columnas.length + (editable ? 3 : 0);

  return (
    <div className="mt-4">
      <p className="text-xs mb-3" style={cSlate}>
        {editable
          ? "Insumos ya comprados, con la cantidad de cada sede en su columna. El técnico los consume directo en las actividades: el consumo descuenta existencias y carga su valor al presupuesto de la sede, sin aprobación."
          : "Existencias disponibles en tus sedes. Se descuentan solas cuando cargas un consumo en una actividad."}
      </p>

      {/* Totales en dinero, solo para quien ve costos (el técnico no) */}
      {editable && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3 mb-3">
          <Stat label="Bodega general" value={money(valorTotal)} icon={<Wallet size={14} />} color={COLORS.orange}
            sub={`${articulos.length} artículo(s) · todas las sedes`} />
          {sedes.map((s) => {
            const xs = registros.filter((x) => x.sedeId === s.id);
            return (
              <Stat key={s.id} label={s.nombre} value={money(valorDe(xs))} icon={<Building2 size={14} />} color={COLORS.charcoal}
                sub={`${xs.filter((x) => x.cantidad > 0).length} con existencias`} />
            );
          })}
        </div>
      )}

      {/* Tabla compacta: filtros en los encabezados; una columna de cantidad por sede */}
      <div className="flex items-center gap-2 mb-2 flex-wrap">
        <p className="text-[11px] flex-1 min-w-40 text-left" style={cSlate}>
          {hayFiltro ? <>Mostrando {visibles.length} de {articulos.length} artículo(s).{" "}
            <button onClick={() => { setQ(""); setFSku(""); setFEstado("todos"); setFSede("todas"); }} className="font-semibold" style={cOrange}>Quitar filtros</button></>
            : `${articulos.length} artículo(s)`}
        </p>
        {editable && (
          <button onClick={() => setNuevo({ nombre: "", unidad: "u", cantidad: 0, costoUnitario: 0, minimo: 0, sedeId: fSede === "todas" ? sedes[0]?.id || "" : fSede })}
            className="flex items-center gap-1.5 text-xs font-semibold px-3 py-1.5 rounded-md text-white shrink-0" style={{ background: COLORS.orange }}>
            <Plus size={13} /> Agregar artículo
          </button>
        )}
      </div>
      <div className="border rounded-md overflow-x-auto bg-white" style={bLine}>
        <table className="w-full border-collapse text-xs text-left" style={{ minWidth: 380 + columnas.length * 64 + (editable ? 170 : 0) }}>
          <thead>
            <tr style={{ background: COLORS.cream }}>
              {th("nombre", "Artículo", "sticky left-0 z-[1] bg-[inherit]")}
              {columnas.map((s) => (
                <th key={s.id} className={`${thPlano} text-center`} style={{ ...cSlate, whiteSpace: "normal", minWidth: 60 }}>{s.nombre}</th>
              ))}
              {columnas.length > 1 && th("cantidad", "Total", "text-center")}
              {editable && th("costo", "Costo u.", "text-right")}
              {editable && th("valor", "Valor", "text-right")}
              <th className={thPlano} style={cSlate}>Unidad</th>
              {th("sku", "SKU")}
              {th("estado", "Estado")}
              <th className={thPlano} />
              {editable && <th className={thPlano} />}
            </tr>
            <tr style={{ background: COLORS.cream }}>
              <th className="px-2 pb-1.5 sticky left-0 z-[1] bg-[inherit]">
                <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar artículo…" className={FILTRO_TH} style={inputStyle} />
              </th>
              <th className="px-2 pb-1.5" colSpan={columnas.length + (columnas.length > 1 ? 1 : 0)}>
                {sedes.length > 1 && (
                  <select value={fSede} onChange={(e) => setFSede(e.target.value)} className={FILTRO_TH} style={inputStyle}>
                    <option value="todas">Todas las sedes</option>
                    {sedes.map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}
                  </select>
                )}
              </th>
              {editable && vacioTh}
              {editable && vacioTh}
              {vacioTh}
              <th className="px-2 pb-1.5">
                <input value={fSku} onChange={(e) => setFSku(e.target.value)} placeholder="SKU…" className={FILTRO_TH} style={{ ...inputStyle, width: 72 }} />
              </th>
              <th className="px-2 pb-1.5">
                <select value={fEstado} onChange={(e) => setFEstado(e.target.value)} className={FILTRO_TH} style={inputStyle}>
                  {FILTROS_BODEGA.map(([id, label]) => <option key={id} value={id}>{label}</option>)}
                </select>
              </th>
              {vacioTh}
              {editable && vacioTh}
            </tr>
          </thead>
          <tbody>
            {visibles.map((a) => {
              const est = META_ESTADO[a.estado];
              return (
                <Fragment key={a.key}>
                <tr className="bg-white" style={{ borderTop: `1px solid ${COLORS.line}` }}>
                  <td className={`${td} sticky left-0 z-[1] bg-white`} style={{ minWidth: 150, maxWidth: 260, boxShadow: `1px 0 0 ${COLORS.line}` }}>{campoNombre(a)}{chipOrigen(a)}</td>
                  {columnas.map((s) => (
                    <td key={s.id} className={`${td} text-center`}>{campoCantidad(a, s, 52)}</td>
                  ))}
                  {columnas.length > 1 && <td className={`${td} text-center font-bold`} style={cChar}>{a.cantidad}</td>}
                  {editable && <td className={td}>{campoCosto(a, 64)}</td>}
                  {editable && <td className={`${td} text-right whitespace-nowrap`} style={{ ...cOrange, fontWeight: 700 }}>{money(a.valor)}</td>}
                  <td className={td}>{campoUnidad(a, 52)}</td>
                  <td className={td}>{campoSku(a)}</td>
                  <td className={td}><Chip color={est.color}>{est.label}</Chip></td>
                  <td className={td}>
                    <button type="button" onClick={() => setAbiertoMov(abiertoMov === a.key ? null : a.key)} title="Movimientos del material"
                      className="flex items-center gap-1 text-[10px] font-semibold px-1.5 py-1 rounded border bg-white whitespace-nowrap"
                      style={{ borderColor: COLORS.line, color: abiertoMov === a.key ? COLORS.orange : COLORS.charcoal }}>
                      <Clock size={11} /> Movimientos
                    </button>
                  </td>
                  {editable && <td className={td}><DeleteBtn onConfirm={() => borrar(a)} /></td>}
                </tr>
                {abiertoMov === a.key && (
                  <tr style={{ background: COLORS.cream }}>
                    <td colSpan={nCols + (columnas.length > 1 ? 1 : 0)} className="px-3 py-2">
                      <p className="text-[10px] font-semibold uppercase tracking-wide mb-1" style={cSlate}>Movimientos · {a.nombre}</p>
                      <BitacoraMaterial ids={a.enColumnas.map((x) => x.id)} data={data} unidad={a.unidad || "u"} variasSedes={a.enColumnas.length > 1} />
                    </td>
                  </tr>
                )}
                </Fragment>
              );
            })}
            {visibles.length === 0 && (
              <tr><td colSpan={nCols + (columnas.length > 1 ? 1 : 0)} className="px-3 py-5 text-sm text-center" style={cSlate}>{vacio}</td></tr>
            )}
          </tbody>
          {editable && visibles.length > 0 && (
            <tfoot>
              <tr style={{ borderTop: `2px solid ${COLORS.line}`, background: COLORS.cream }}>
                <td className="px-2 py-1.5 text-[11px] font-semibold sticky left-0 bg-[inherit]" style={cChar}>{visibles.length} artículo(s)</td>
                <td colSpan={columnas.length + (columnas.length > 1 ? 1 : 0) + 1} />
                <td className="px-2 py-1.5 text-right font-bold whitespace-nowrap" style={cOrange}>{money(visibles.reduce((s, a) => s + a.valor, 0))}</td>
                <td colSpan={4} />
              </tr>
            </tfoot>
          )}
        </table>
      </div>
      {editable && (
        <p className="text-[10px] mt-2" style={cSlate}>
          Escribe una cantidad en la columna de una sede donde el artículo aún no existe para agregarlo allí. Al borrar con una sede filtrada solo se quita de esa sede.
        </p>
      )}

      {nuevo && (
        <Modal title="Nuevo artículo de bodega" onClose={() => setNuevo(null)}>
          <div className="space-y-3">
            <Field label="Nombre del artículo">
              <input autoFocus value={nuevo.nombre} onChange={(e) => setNuevo({ ...nuevo, nombre: e.target.value })}
                placeholder="Ej. Foco LED 18W" className={inputCls} style={inputStyle} />
            </Field>
            {mapa.has(claveArticulo(nuevo.nombre)) && (
              <p className="text-[11px]" style={{ color: COLORS.ambar }}>Este artículo ya existe; para otra sede basta con escribir su cantidad en la tabla.</p>
            )}
            <Field label="Sede">
              <select value={nuevo.sedeId} onChange={(e) => setNuevo({ ...nuevo, sedeId: e.target.value })} className={inputCls} style={inputStyle}>
                {sedes.map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}
              </select>
            </Field>
            <div className="grid grid-cols-2 gap-2">
              <Field label="Cantidad inicial">
                <input type="number" min="0" value={nuevo.cantidad}
                  onChange={(e) => setNuevo({ ...nuevo, cantidad: Number(e.target.value) || 0 })} className={inputCls} style={inputStyle} />
              </Field>
              <Field label="Unidad">
                <input value={nuevo.unidad} onChange={(e) => setNuevo({ ...nuevo, unidad: e.target.value })}
                  placeholder="u, galón, rollo…" className={inputCls} style={inputStyle} />
              </Field>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <Field label="Costo unitario (USD)">
                <input type="number" min="0" step="0.01" value={nuevo.costoUnitario}
                  onChange={(e) => setNuevo({ ...nuevo, costoUnitario: Number(e.target.value) || 0 })} className={inputCls} style={inputStyle} />
              </Field>
              <Field label="Mínimo de alerta">
                <input type="number" min="0" value={nuevo.minimo}
                  onChange={(e) => setNuevo({ ...nuevo, minimo: Number(e.target.value) || 0 })} className={inputCls} style={inputStyle} />
              </Field>
            </div>
            <button disabled={!nuevo.nombre.trim() || !nuevo.sedeId
                || !!mapa.get(claveArticulo(nuevo.nombre))?.porSede[nuevo.sedeId]}
              onClick={() => {
                const idNuevo = uid("stk"), cantNueva = Number(nuevo.cantidad) || 0;
                persist((data) => conMovStock({ ...data, stock: asignarSkus([...(data.stock || []), { ...nuevo, id: idNuevo, nombre: nuevo.nombre.trim() }]) },
                  cantNueva > 0 ? [nuevoMovStock({ id: uid("mov"), reg: { id: idNuevo, sedeId: nuevo.sedeId }, tipo: "creado", delta: cantNueva, antes: 0, despues: cantNueva, usuario: user, detalle: "Creado en Bodega" })] : []));
                setNuevo(null);
              }}
              className="w-full py-2.5 rounded-md font-semibold text-sm text-white disabled:opacity-40" style={{ background: COLORS.orange }}>
              Agregar a bodega
            </button>
          </div>
        </Modal>
      )}
    </div>
  );
}

/* ============================================================================
   15e. EXPORTACIÓN A EXCEL (CSV) desde la tabla de Actividades
   ========================================================================= */

/* Exporta a CSV lo que muestra la tabla (ya filtrado): una fila por orden.
   Con conValores = false (técnico) no sale ninguna cifra de costo. */
function exportarActividadesCSV(filas, data, { conValores = true, secciones = SECCIONES_TODAS, omitirVacias = false } = {}) {
  const horas = (ms) => (ms == null ? "" : (ms / 3600000).toFixed(2));
  // Cantidades siempre; el precio solo si el usuario puede ver costos
  const textoMateriales = (o) => [
    ...(o.consumos || []).map((c) => `${c.nombre} x ${c.cantidad} ${c.unidad || "u"}${conValores ? ` = ${(c.cantidad * c.costoUnitario).toFixed(2)}` : ""}`),
    ...(o.estado === "completada" ? [] : (o.necesidades || [])).filter((n) => !n.consumido && !n.noRequerido && !["cancelado", "usado"].includes(n.estado))
      .map((n) => `${n.nombre} x ${n.cantidad} ${n.unidad || "u"} (${ESTADOS_NECESIDAD[n.estado]?.label || n.estado})`),
    ...(o.materiales || []).map((m) => `${m.nombre} x ${m.cantidad} ${m.unidad || "u"}`),
  ].join(" | ");
  const textoChecklist = (o) => (o.checklist || []).filter((p) => p.tipo !== "texto")
    .map((p) => `${p.texto || p.label || ""}: ${p.tipo === "check" ? (p.valor ? "si" : "no") : (p.valor ?? "")}`).join(" | ");
  const textoServicios = (r) => (r.lineas || []).map((l) => `${l.tipo}: ${l.detalle} x ${l.cantidad} ${l.unidad}${conValores && l.costo != null ? ` = ${totalLinea(l).toFixed(2)}` : ""}`).join(" | ");
  // opc: columna opcional que depende de una sección elegida
  const columnas = [
    { t: "Tipo", v: (r) => tipoMeta(r.tipo).label },
    { t: "Codigo", v: (r) => r.codigo },
    { t: "Descripcion", v: (r) => r.titulo },
    { t: "Sede", v: (r) => sedeNombre(data.sedes, r.sedeId) },
    { t: "Ubicacion", v: (r) => r.ubicacion },
    { t: "Criticidad", v: (r) => (r.criticidad ? (CRITICIDAD[r.criticidad]?.label || r.criticidad) : "") },
    { t: "Estado", v: (r) => ESTADOS[r.estado]?.label || r.estado },
    { t: "Area", v: (r) => (r.infra ? "Infraestructura" : "Mantenimiento") },
    { t: "Fecha solicitud", v: (r) => r.fSol || "" },
    { t: "Fecha programada", v: (r) => r.fProg || "" },
    { t: "Fecha cierre", v: (r) => r.raw?.fechaCompletada || "" },
    { t: "Hora cierre", v: (r) => r.raw?.horaCompletada || "" },
    { t: "Responsable", v: (r) => (r.tecnicoId ? usuarioNombre(data.usuarios, r.tecnicoId) : "") },
    { t: "Solicitante", v: (r) => (r.raw?.solicitanteId ? usuarioNombre(data.usuarios, r.raw.solicitanteId) : "") },
    { t: "Materiales", sec: "materiales", opc: true, v: (r) => textoMateriales(r.raw || {}) },
    { t: "Servicios", sec: "materiales", opc: true, v: textoServicios },
    ...(conValores ? [
      { t: "Valor materiales USD", sec: "materiales", v: (r) => (r.desglose?.total || 0).toFixed(2) },
      { t: "Valor servicios USD", sec: "materiales", v: (r) => (r.valorServ || 0).toFixed(2) },
      { t: "Valor total USD", v: (r) => (r.valor || 0).toFixed(2) },
    ] : []),
    { t: "Checklist", sec: "checklist", opc: true, v: (r) => textoChecklist(r.raw || {}) },
    { t: "Calificacion", v: (r) => r.calif || "" },
    { t: "Comentario calificacion", v: (r) => r.raw?.comentarioCalif || "" },
    { t: "MTTA (h)", v: (r) => horas(r.mtta) },
    { t: "MTTR (h)", v: (r) => horas(r.mttr) },
    { t: "Tiempo trabajado (min)", v: (r) => r.minutos || "" },
    { t: "Observaciones", sec: "bitacora", opc: true, v: (r) => registroVisible(r.raw?.observaciones) },
    { t: "Resolucion", sec: "bitacora", opc: true, v: (r) => resolucionDe(r.raw || {}) },
    { t: "Informes adjuntos", opc: true, v: (r) => adjuntosDe(r.raw).map((a) => a.url).join(" ") },
  ].filter((c) => !c.sec || secciones[c.sec]);
  const esc = (v) => {
    const t = String(v ?? "").replace(/"/g, '""').replace(/\r?\n/g, " ");
    return /[",;]/.test(t) ? `"${t}"` : t;
  };
  const valores = filas.map((r) => columnas.map((c) => c.v(r)));
  // Sin contenido en ninguna fila: la columna opcional se quita
  const cols = columnas.map((c, k) => (!((omitirVacias || c.t === "Informes adjuntos") && c.opc && valores.every((fila) => !String(fila[k] ?? "").trim()))));
  const cab = columnas.filter((_, k) => cols[k]).map((c) => esc(c.t)).join(",");
  const filasCsv = valores.map((fila) => fila.filter((_, k) => cols[k]).map(esc).join(","));

  // BOM para que Excel respete tildes
  const csv = "\uFEFF" + [cab, ...filasCsv].join("\r\n");
  const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8;" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `actividades-${fmtDate(new Date())}.csv`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}


/* ============================================================================
   RESUMEN DE GESTIÓN  ·  narrativa automática basada en los indicadores reales

   No hay redacción libre: cada oración se arma a partir de datos calculados
   (KPIs, cumplimiento, presupuesto, recurrencias). Mismo generador para la
   tarjeta del Dashboard y para el reporte impreso, así siempre coinciden.
   ========================================================================= */

/* Grupos de falla para detectar recurrencias leyendo la descripción de las
   solicitudes (sin mayúsculas ni tildes). Es provisional: cuando exista el
   campo "categoría de falla" en la solicitud, este listado se reemplaza por
   ese campo en grupoDeFalla(). Una solicitud puede caer en varios grupos. */
const GRUPOS_FALLA = [
  { id: "fugas", nombre: "fugas de agua", palabras: ["fuga", "gotea", "desborda", "tapado", "se va el agua", "pierde agua", "filtra", "no descarga"] },
  { id: "chapas", nombre: "chapas y cerraduras", palabras: ["chapa", "cerradura", "manija", "pestillo", "tranca", "cerradero"] },
  { id: "puertas", nombre: "puertas descuadradas o topes", palabras: ["descuadrada", "tope", "roza", "no cierra", "no engancha"] },
  { id: "vidrios", nombre: "vidrios y espejos", palabras: ["vidrio", "espejo"] },
  { id: "electricidad", nombre: "electricidad", palabras: ["breaker", "braker", "lampara", "energia", "tablero", "electrico", "sensor", "luz"] },
  { id: "sanitarios", nombre: "llaves y sanitarios", palabras: ["llave", "grifo", "lavamanos", "inodoro", "urinario", "bebedero"] },
];

/* Ids de los grupos de falla en los que cae una solicitud. */
function gruposDeFalla(sol) {
  const texto = sinTildes(sol.descripcion);
  return GRUPOS_FALLA.filter((g) => g.palabras.some((w) => texto.includes(sinTildes(w)))).map((g) => g.id);
}

/* Recurrencia de una sede: solicitudes de los últimos 3 meses (incluido el
   elegido) por grupo de falla. Devuelve el grupo con más solicitudes si
   llega a 3, o null. */
function recurrenciaPorGrupo(data, sedeId, mesFinal, ventanaMeses = 3, minimo = 3) {
  const [y, m] = mesFinal.split("-").map(Number);
  const claves = new Set();
  for (let i = 0; i < ventanaMeses; i++) {
    const d = new Date(y, m - 1 - i, 1);
    claves.add(`${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}`);
  }
  const enVentana = (data.solicitudes || []).filter((s) => s.sedeId === sedeId && s.fecha && claves.has(mesKey(s.fecha)));

  const porGrupo = {};
  enVentana.forEach((s) => gruposDeFalla(s).forEach((g) => (porGrupo[g] = porGrupo[g] || []).push(s)));

  // El de más solicitudes; en empate, el que aparece primero en GRUPOS_FALLA
  const ganador = GRUPOS_FALLA
    .map((g) => ({ grupo: g, sols: porGrupo[g.id] || [] }))
    .reduce((mejor, x) => (x.sols.length > (mejor?.sols.length || 0) ? x : mejor), null);
  if (!ganador || ganador.sols.length < minimo) return null;

  const primera = ganador.sols.map((s) => s.fecha).sort()[0];
  return {
    grupo: ganador.grupo,
    count: ganador.sols.length,
    desde: mesKey(primera),
    conFuga: ganador.grupo.id === "sanitarios" ? ganador.sols.filter((s) => gruposDeFalla(s).includes("fugas")).length : 0,
  };
}

/* Resumen del mes: un párrafo general en lenguaje simple (cifras clave en
   negrita) y una viñeta por sede. Devuelve datos, no HTML ni JSX, para que
   la tarjeta (React) y el reporte impreso muestren el mismo contenido.
   ========================================================================= */
function generarResumenUnificado(data, sedes, mes) {
  const sedeIds = sedes.map((s) => s.id);
  const plural = (n, uno, varios) => (n === 1 ? uno : varios);
  const dinero = (n) => `$${(Number(n) || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const corto = (t, max = 40) => (t.length > max ? `${t.slice(0, max - 1).trim()}…` : t);
  const lista = (xs) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} y ${xs[xs.length - 1]}`);
  const nombreMes = (key) => {
    const [yy, mm] = key.split("-").map(Number);
    return `${MESES[mm - 1]}${yy !== Number(mes.slice(0, 4)) ? ` ${yy}` : ""}`;
  };
  const tiempo = (dias) => {
    const h = dias * 24;
    if (h < 24) { const r = Math.max(1, Math.round(h)); return `${r} ${plural(r, "hora", "horas")}`; }
    return `${dias.toFixed(1)} días`;
  };

  // Solicitudes del mes (por fecha de reporte) y servicios esperando al cliente
  const solicitudesDe = (ids) => (data.solicitudes || []).filter((s) => ids.includes(s.sedeId) && s.fecha && mesKey(s.fecha) === mes);
  const porAprobarDe = (ids) => (data.servicios || []).filter((x) => ids.includes(x.sedeId) && x.estado === "por_aprobar");
  const montoServicio = (x) => Number(x.presupuesto) || 0;

  const kpi = indicadoresMes(data, sedeIds, mes);
  const avance = avancePlan(data, sedeIds, mes);
  const presuSedes = sedes.map((s) => presupuestoSedeMes(data, s.id, mes));
  const presupuesto = presuSedes.reduce((a, x) => a + x.presupuesto, 0);
  const gastado = presuSedes.reduce((a, x) => a + x.gastado, 0);
  // Recibidas por mes de reporte; resueltas y satisfacción por mes de cierre
  const resueltasDe = (ids) => (data.solicitudes || []).filter((s) => ids.includes(s.sedeId) && mesCierre(s) === mes);
  const anteriores = (xs) => xs.filter((s) => s.fecha && mesKey(s.fecha) < mes).length;
  const delMes = solicitudesDe(sedeIds);
  const resueltasMes = resueltasDe(sedeIds);
  const resueltas = resueltasMes.length;
  const abiertas = abiertasAlCierre(data, sedeIds, mes).length;
  const sat = satisfaccion({ ...data, solicitudes: resueltasMes }, sedeIds);
  const porAprobar = porAprobarDe(sedeIds);
  const montoPorAprobar = porAprobar.reduce((a, x) => a + montoServicio(x), 0);

  // --- Párrafo general ---
  const p = [];
  const txt = (t) => p.push({ t, b: false });
  const neg = (t) => p.push({ t, b: true });
  const etiqueta = mesLabel(mes);

  // 1. Solicitudes y preventivos
  txt(`${etiqueta.charAt(0).toUpperCase()}${etiqueta.slice(1)}. `);
  txt(delMes.length > 0 ? plural(delMes.length, "Se recibió ", "Se recibieron ") : "No se recibieron solicitudes");
  if (delMes.length > 0) neg(`${delMes.length} ${plural(delMes.length, "solicitud", "solicitudes")}`);
  if (resueltas > 0) {
    txt(plural(resueltas, " y se resolvió ", " y se resolvieron "));
    neg(`${resueltas}`);
    const prev = anteriores(resueltasMes);
    if (prev > 0) txt(` (${prev} ${plural(prev, "venía", "venían")} de meses anteriores)`);
  }
  if (avance.total > 0) {
    txt(plural(avance.completadas, "; se cumplió ", "; se cumplieron "));
    neg(`${avance.completadas} de ${plural(avance.total, "1 preventivo programado", `los ${avance.total} preventivos programados`)}`);
    txt(" (");
    neg(`${avance.cumplimiento.toFixed(0)}%`);
    txt(")");
  }
  txt(". ");

  // 2. Tiempo de atención por criticidad (sin criticidad cuenta como media)
  const NOMBRE_CRIT = { critico: "las críticas", alta: "las altas", media: "las medias", baja: "las bajas" };
  const tiempos = kpi.porCriticidad.filter((c) => c.mttr !== null);
  if (tiempos.length > 0) {
    txt("Las solicitudes se atendieron en ");
    tiempos.forEach((c, i) => {
      if (i > 0) txt(i === tiempos.length - 1 ? " y en " : ", en ");
      neg(tiempo(c.mttr));
      txt(`${i === 0 ? " en promedio" : ""} ${NOMBRE_CRIT[c.id]}`);
    });
    txt(". ");
  }
  // MTTA: cuánto tardó en iniciarse cada orden
  const inicios = kpi.porCriticidad.filter((c) => c.mtta !== null && c.mtta !== undefined);
  if (inicios.length > 0) {
    txt("Las órdenes se iniciaron en ");
    inicios.forEach((c, i) => {
      if (i > 0) txt(i === inicios.length - 1 ? " y en " : ", en ");
      neg(tiempo(c.mtta));
      txt(`${i === 0 ? " en promedio" : ""} ${NOMBRE_CRIT[c.id]}`);
    });
    txt(". ");
  }

  // 3. Presupuesto de materiales (se muestra el exceso, no se recorta a cero)
  txt("Se usó ");
  neg(dinero(gastado));
  if (presupuesto > 0) {
    txt(" del presupuesto de materiales de ");
    neg(dinero(presupuesto));
    if (gastado > presupuesto) { txt(" (superó el presupuesto en "); neg(dinero(gastado - presupuesto)); txt(")"); }
  } else {
    txt(" en materiales (sin presupuesto cargado)");
  }
  txt(". ");

  // 4. Satisfacción, solo con las solicitudes del mes
  if (sat.promedio !== null) {
    txt("La satisfacción de los usuarios fue de ");
    neg(`${sat.promedio.toFixed(1)} sobre 5`);
    txt(` (${sat.total} ${plural(sat.total, "calificación", "calificaciones")}). `);
  }

  // 5. Pendientes
  if (abiertas === 0 && porAprobar.length === 0) {
    txt("No quedan pendientes.");
  } else {
    txt("Quedan pendientes ");
    if (abiertas > 0) neg(`${abiertas} ${plural(abiertas, "solicitud abierta", "solicitudes abiertas")} al cierre del mes`);
    if (abiertas > 0 && porAprobar.length > 0) txt(" y ");
    if (porAprobar.length > 0) {
      neg(`${porAprobar.length} ${plural(porAprobar.length, "servicio", "servicios")} por ${dinero(montoPorAprobar)}`);
      txt(` que ${plural(porAprobar.length, "espera", "esperan")} su aprobación`);
    }
    txt(".");
  }

  // --- Una viñeta por sede, siempre en el mismo orden ---
  const vinetas = sedes.map((s) => {
    const partes = [];
    const sols = solicitudesDe([s.id]);
    const resSede = resueltasDe([s.id]);
    const prevSede = anteriores(resSede);
    const abiertasSede = abiertasAlCierre(data, [s.id], mes).length;
    partes.push([
      sols.length > 0 ? `${sols.length} ${plural(sols.length, "solicitud recibida", "solicitudes recibidas")}` : "sin solicitudes nuevas",
      resSede.length > 0 ? `${resSede.length} ${plural(resSede.length, "resuelta", "resueltas")}${prevSede > 0 ? ` (${prevSede} de meses anteriores)` : ""}` : "",
      abiertasSede > 0 ? `${abiertasSede} ${plural(abiertasSede, "pendiente", "pendientes")}` : "",
    ].filter(Boolean).join(", "));

    const av = avancePlan(data, [s.id], mes);
    if (av.total > 0) {
      const faltan = [av.sinProgramar ? `${av.sinProgramar} sin programar` : "", av.noRealizadas ? `${av.noRealizadas} no realizada(s)` : "",
        av.conAtraso ? `${av.conAtraso} cumplida(s) con atraso` : ""].filter(Boolean).join(", ");
      partes.push(`${av.completadas} de ${av.total} ${plural(av.total, "preventivo", "preventivos")}${faltan ? ` (${faltan})` : ""}`);
    }

    const ps = presupuestoSedeMes(data, s.id, mes);
    partes.push(ps.presupuesto > 0
      ? `${dinero(ps.gastado)} de ${dinero(ps.presupuesto)} en materiales${ps.gastado > ps.presupuesto ? " (superó el presupuesto)" : ""}`
      : `${dinero(ps.gastado)} en materiales`);

    const srv = porAprobarDe([s.id]);
    if (srv.length === 1) {
      partes.push(`Servicio de ${dinero(montoServicio(srv[0]))} por aprobar (${corto(tituloServicio(srv[0]))})`);
    } else if (srv.length > 1) {
      const total = srv.reduce((a, x) => a + montoServicio(x), 0);
      partes.push(`${srv.length} servicios por aprobar por ${dinero(total)} (${lista(srv.map((x) => corto(tituloServicio(x), 30)))})`);
    }

    const rec = recurrenciaPorGrupo(data, s.id, mes);
    if (rec) {
      partes.push(`Alerta: ${rec.count} solicitudes por ${rec.grupo.nombre} desde ${nombreMes(rec.desde)}${rec.conFuga > 0 ? ` (${rec.conFuga} con fuga de agua)` : ""}`);
    }

    return { sedeId: s.id, nombre: s.nombre, texto: partes.join(" · ") };
  });

  return { parrafo: p, vinetas };
}


/* ============================================================================
   GRÁFICOS EN SVG PARA IMPRESIÓN
   El documento imprimible es HTML autónomo, así que las gráficas se dibujan
   a mano en SVG en lugar de usar la librería de la pantalla.
   ========================================================================= */

const _esc = (v) => String(v ?? "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));

/* Barras verticales agrupadas. series: [{nombre,color,valores[]}] */
function svgBarras(labels, series, { w = 500, h = 150, fmt = (v) => v } = {}) {
  const pad = { t: 12, r: 8, b: 26, l: 34 };
  const iw = w - pad.l - pad.r, ih = h - pad.t - pad.b;
  const max = Math.max(1, ...series.flatMap((s) => s.valores));
  const paso = iw / Math.max(1, labels.length);
  const bw = Math.min(26, (paso * 0.62) / series.length);

  const ejes = [0, 0.5, 1].map((f) => {
    const y = pad.t + ih - f * ih;
    return `<line x1="${pad.l}" y1="${y}" x2="${w - pad.r}" y2="${y}" stroke="#E3E0D8"/>
            <text x="${pad.l - 5}" y="${y + 3}" text-anchor="end" font-size="7" fill="#8D939B">${fmt(Math.round(max * f))}</text>`;
  }).join("");

  const barras = labels.map((l, i) => {
    const cx = pad.l + paso * i + paso / 2;
    const grupo = series.map((s, j) => {
      const v = s.valores[i] || 0;
      const bh = (v / max) * ih;
      const x = cx - (bw * series.length) / 2 + bw * j;
      return `<rect x="${x}" y="${pad.t + ih - bh}" width="${bw - 1.5}" height="${Math.max(0, bh)}" fill="${s.color}" rx="1"/>` +
        (v > 0 ? `<text x="${x + bw / 2 - 0.75}" y="${pad.t + ih - bh - 2.5}" text-anchor="middle" font-size="6.5" fill="#35383C">${fmt(v)}</text>` : "");
    }).join("");
    return grupo + `<text x="${cx}" y="${h - 8}" text-anchor="middle" font-size="7" fill="#787D85">${_esc(l)}</text>`;
  }).join("");

  const leyenda = series.length > 1
    ? `<g>${series.map((s, i) =>
        `<rect x="${pad.l + i * 78}" y="2" width="7" height="7" fill="${s.color}" rx="1"/>
         <text x="${pad.l + i * 78 + 10}" y="8.5" font-size="7" fill="#787D85">${_esc(s.nombre)}</text>`).join("")}</g>`
    : "";

  return `<svg viewBox="0 0 ${w} ${h}" width="100%" height="${h}">${ejes}${barras}${leyenda}</svg>`;
}

/* Medidor semicircular para MTBF / MTTR */
/* Línea de evolución (costo por estudiante) */
function svgLinea(puntos, { w = 500, h = 150, color = "#ED5B23", fmt = (v) => v } = {}) {
  const pad = { t: 14, r: 12, b: 24, l: 40 };
  const iw = w - pad.l - pad.r, ih = h - pad.t - pad.b;
  const vals = puntos.map((p) => p.v);
  const max = Math.max(0.001, ...vals) * 1.15;
  const paso = puntos.length > 1 ? iw / (puntos.length - 1) : 0;
  const xy = (p, i) => [pad.l + paso * i, pad.t + ih - (p.v / max) * ih];

  const grid = [0, 0.5, 1].map((f) => {
    const y = pad.t + ih - f * ih;
    return `<line x1="${pad.l}" y1="${y}" x2="${w - pad.r}" y2="${y}" stroke="#E3E0D8"/>
            <text x="${pad.l - 5}" y="${y + 3}" text-anchor="end" font-size="7" fill="#8D939B">${fmt(max * f)}</text>`;
  }).join("");

  const d = puntos.map((p, i) => { const [x, y] = xy(p, i); return `${i ? "L" : "M"} ${x} ${y}`; }).join(" ");
  const pts = puntos.map((p, i) => {
    const [x, y] = xy(p, i);
    return `<circle cx="${x}" cy="${y}" r="2.6" fill="${color}"/>
            <text x="${x}" y="${y - 6}" text-anchor="middle" font-size="6.5" fill="#35383C">${fmt(p.v)}</text>
            <text x="${x}" y="${h - 7}" text-anchor="middle" font-size="7" fill="#787D85">${_esc(p.label)}</text>`;
  }).join("");

  return `<svg viewBox="0 0 ${w} ${h}" width="100%" height="${h}">${grid}
    <path d="${d}" stroke="${color}" stroke-width="2" fill="none"/>${pts}</svg>`;
}

/* Barra apilada horizontal (cumplimiento del plan, presupuesto) */
function barraApilada(segmentos, { alto = 11 } = {}) {
  const total = segmentos.reduce((a, s) => a + s.v, 0) || 1;
  return `<div class="stack" style="height:${alto}px">` +
    segmentos.filter((s) => s.v > 0).map((s) =>
      `<span style="width:${(s.v / total) * 100}%;background:${s.c}" title="${_esc(s.n)}"></span>`).join("") +
    `</div>`;
}

/* ============================================================================
   REPORTE DE GESTIÓN MENSUAL
   Sección 1: consolidado de todas las sedes.
   Sección 2: una página por sede, corta pero con sus gráficas e indicadores.
   ========================================================================= */

/* Bloque del resumen unificado para el reporte impreso: si ya hay uno
   generado desde el Dashboard para este mes, se reutiliza tal cual (mismo
   texto en pantalla e impreso); si no, se genera al momento de imprimir. */
function bloqueResumenUnificado(data, sedes, mes) {
  const r = data.resumenesMes?.[mes] || generarResumenUnificado(data, sedes, mes);
  const parrafoHTML = r.parrafo.map((seg) => (seg.b ? `<b>${_esc(seg.t)}</b>` : _esc(seg.t))).join("");
  const vinetasHTML = r.vinetas.map((v) => `<li><b>${_esc(v.nombre)}:</b> ${_esc(v.texto)}</li>`).join("");
  return `<div class="resumen-txt">
    <h4>Resumen del mes${data.resumenesMes?.[mes] ? "" : " (generado al imprimir)"}</h4>
    <p>${parrafoHTML}</p>
    <ul>${vinetasHTML}</ul>
  </div>`;
}

/* Tabla de confiabilidad: criticidad en filas, MTBF y MTTR en columnas.
   Reemplaza a los medidores semicirculares, que ocupaban media página y no
   permitían comparar entre niveles de criticidad. */
function tablaIndicadoresCriticidad(kpi) {
  const num = (v, suf = " d") => (v === null || v === undefined ? "—" : v.toFixed(1) + suf);
  const filas = (kpi.porCriticidad || [])
    .filter((d) => d.fallas > 0 || d.cerrados > 0 || d.atendidos > 0)
    .map((d) => `<tr>
      <td>${_esc(d.label)}</td>
      <td class="c">${num(d.mtbf)}</td>
      <td class="c">${num(d.mtta)}</td>
      <td class="c">${num(d.mttr)}</td>
    </tr>`).join("");
  return `<table class="mini">
    <thead><tr><th>Criticidad</th><th class="c">MTBF</th><th class="c">MTTA</th><th class="c">MTTR</th></tr></thead>
    <tbody>
      ${filas || '<tr><td colspan="4" class="c mut">Sin correctivos este mes.</td></tr>'}
      <tr class="tot-r"><td>Global</td><td class="c">${num(kpi.mtbf)}</td><td class="c">${num(kpi.mtta)}</td><td class="c">${num(kpi.mttr)}</td></tr>
    </tbody>
  </table>`;
}

/* Resumen de lo consumido en el mes: junta el material comprado ya aprobado
   con lo retirado de bodega, agrupado por artículo. Sirve para cuadrar el
   gasto de materiales del mes contra lo que realmente salió. */
function resumenMaterialesHTML(acts) {
  const mapa = {};
  const sumar = (nombre, unidad, cant, costo, origen) => {
    const k = `${nombre}|${unidad}`;
    const m = mapa[k] || (mapa[k] = { nombre, unidad, cant: 0, costo: 0, origenes: new Set() });
    m.cant += Number(cant) || 0;
    m.costo += (Number(cant) || 0) * (Number(costo) || 0);
    m.origenes.add(origen);
  };

  acts.forEach((a) => {
    // Lo retirado de bodega: ya salió físicamente
    (a.consumos || []).forEach((c) => sumar(c.nombre, c.unidad || "u", c.cantidad, c.costoUnitario, "Bodega"));
  });

  const filas = Object.values(mapa)
    .sort((x, y) => y.costo - x.costo)
    .map((m) => `<tr>
      <td>${_esc(m.nombre)}</td>
      <td class="c">${Number(m.cant.toFixed(2))} ${_esc(m.unidad)}</td>
      <td class="c mut">${[...m.origenes].join(" + ")}</td>
      <td class="r">${money(m.costo)}</td>
    </tr>`).join("");

  const total = Object.values(mapa).reduce((s, m) => s + m.costo, 0);
  if (!filas) return '<p class="mut">Sin materiales ni consumos registrados este mes.</p>';

  return `<table class="mini">
    <thead><tr><th>Material</th><th class="c">Cantidad</th><th class="c">Origen</th><th class="r">Costo</th></tr></thead>
    <tbody>${filas}
      <tr class="tot-r"><td colspan="3">Total materiales y bodega</td><td class="r">${money(total)}</td></tr>
    </tbody>
  </table>`;
}

function filaCumplimiento(a, nombre) {
  const pct = a.cumplimiento;
  const c = pct === null ? "#8D939B" : pct >= 80 ? "#2E7D5B" : pct >= 50 ? "#D9A441" : "#C1442D";
  return `<div class="cump">
    <div class="cump-h"><span>${_esc(nombre)}</span><b style="color:${c}">${pct === null ? "—" : pct.toFixed(0) + "%"}</b></div>
    ${barraApilada([
      { n: "Completadas", v: a.completadas, c: "#2E7D5B" },
      { n: "En Ejecución", v: a.enEjecucion, c: "#ED5B23" },
      { n: "Cumplida con atraso", v: a.conAtraso, c: "#D9A441" },
      { n: "Sin Programar", v: a.sinProgramar, c: "#C1442D" },
      { n: "No realizada", v: a.noRealizadas, c: "#7A1F1F" },
    ])}
    <span class="cump-d">${resumenAvance(a)}</span>
  </div>`;
}

function filaPresupuesto(p) {
  const est = ESTADO_PRESUPUESTO[p.estado];
  return `<div class="cump">
    <div class="cump-h"><span>${_esc(p.nombre)}</span><b style="color:${est.color}">${money(p.gastado)} / ${money(p.presupuesto)}</b></div>
    ${barraApilada([
      { n: "Gastado", v: p.gastado, c: est.color },
      { n: "Disponible", v: Math.max(0, p.disponible), c: "#E3E0D8" },
    ])}
    <span class="cump-d">${est.label}${p.costoServicios > 0 ? ` · servicios externos ${money(p.costoServicios)}` : ""}</span>
  </div>`;
}

function tablaCostos(kpi) {
  const fila = (l, v, c) => v > 0
    ? `<tr><td><span class="pt" style="background:${c}"></span>${_esc(l)}</td><td class="r">${money(v)}</td>
       <td class="r mut">${kpi.costoTotal ? ((v / kpi.costoTotal) * 100).toFixed(0) : 0}%</td></tr>` : "";
  return `<table class="mini">
    <tbody>
      ${fila("Fee de servicio", kpi.costoFee, "#2E7D5B")}
      ${fila("Materiales y bodega", kpi.costoMateriales, "#ED5B23")}
      ${fila("Servicios externos", kpi.costoServicios, "#3B6EA5")}
      <tr class="tot-r"><td>Total del mes</td><td class="r">${money(kpi.costoTotal)}</td><td></td></tr>
      ${kpi.costoPorEstudiante !== null
        ? `<tr><td>Costo por estudiante</td><td class="r">${money(kpi.costoPorEstudiante)}</td><td class="r mut">${kpi.estudiantes} est.</td></tr>` : ""}
    </tbody></table>`;
}

function construirReporteMensualHTML(data, mes) {
  const sedes = data.sedes;
  const ids = sedes.map((s) => s.id);
  const kpi = indicadoresMes(data, ids, mes);
  const glob = presupuestoGlobalMes(data, mes);
  const avanceG = avancePlan(data, ids, mes);
  const serie = serieCostoEstudiante(data, ids, mes).map((p) => ({ label: p.mes, v: p.costo }));
  const resumen = data.resumenesMes?.[mes] || generarResumenUnificado(data, sedes, mes);

  // Actividades del mes, de los tres tipos
  const ordMes = data.ordenes.filter((o) => mesContable(o) === mes);
  const solMes = data.solicitudes.filter((s) => mesKey(s.fecha) === mes);   // reportadas en el mes
  const srvMes = (data.servicios || []).filter((s) => mesKey(s.fecha) === mes);
  const totalAct = ordMes.length + solMes.length + srvMes.length;

  const porSede = sedes.map((s) => ({
    nombre: s.nombre,
    prev: data.ordenes.filter((o) => o.sedeId === s.id && mesContable(o) === mes).length,
    corr: data.solicitudes.filter((x) => x.sedeId === s.id && mesKey(x.fecha) === mes).length,
    serv: (data.servicios || []).filter((x) => x.sedeId === s.id && mesKey(x.fecha) === mes).length,
  }));

  const graficaActividades = svgBarras(
    porSede.map((p) => p.nombre.length > 11 ? p.nombre.slice(0, 10) + "…" : p.nombre),
    [
      { nombre: "Preventivos", color: "#ED5B23", valores: porSede.map((p) => p.prev) },
      { nombre: "Correctivos", color: "#35383C", valores: porSede.map((p) => p.corr) },
      { nombre: "Servicios", color: "#3B6EA5", valores: porSede.map((p) => p.serv) },
    ], { w: 470, h: 140 });

  const parrafoHTML = resumen.parrafo.map((seg) => (seg.b ? `<b>${_esc(seg.t)}</b>` : _esc(seg.t))).join("");
  // El pie se repite en cada página: al cortar por secciones, cada hoja es independiente
  const pie = `<div class="pie"><span>IndustriaMe S.A.S. · Reporte de gestión ${_esc(mesLabel(mes))}</span><span>Generado el ${_esc(fmtDate(new Date()))} ${_esc(fmtHora(new Date()))}</span></div>`;

  /* --- Desglose por sede: cada una en su propia página --- */
  const seccionesSede = sedes.map((s) => {
    const k = indicadoresMes(data, [s.id], mes);
    const p = { ...presupuestoSedeMes(data, s.id, mes), nombre: s.nombre };
    const a = avancePlan(data, [s.id], mes);
    const nota = resumen.vinetas.find((v) => v.nombre === s.nombre);
    const acts = [
      ...data.ordenes.filter((o) => o.sedeId === s.id && mesContable(o) === mes).map((o) => ({ ...o, tipo: "preventivo" })),
      ...data.solicitudes.filter((x) => x.sedeId === s.id && mesContable(x) === mes).map((x) => ({ ...x, tipo: "correctivo", tarea: x.descripcion })),
      ...(data.servicios || []).filter((x) => x.sedeId === s.id && mesKey(x.fecha) === mes).map((x) => ({ ...x, tipo: "servicio", tarea: tituloServicio(x) })),
    ].sort((x, y) => (x.fechaProgramada || x.fecha || "").localeCompare(y.fechaProgramada || y.fecha || ""));

    const filas = acts.map((x) => `<tr>
        <td><b>${_esc(x.codigo)}</b></td>
        <td>${_esc(tipoMeta(x.tipo).label)}</td>
        <td>${_esc(x.tarea)}</td>
        <td class="c">${_esc(x.fechaCompletada || x.fechaProgramada || x.fecha || "—")}</td>
        <td class="c">${_esc(ESTADOS[x.estado]?.label || x.estado)}</td>
        <td class="r">${costoActividadBase(x) > 0 ? money(costoActividadBase(x)) : "—"}</td>
      </tr>`).join("");

    return `<section class="sede pagina">
      <div class="sede-h">
        <div><h2>${_esc(s.nombre)}</h2>
          <p class="mut">${s.estudiantes || 0} estudiantes${s.constructor ? ` · ${_esc(s.constructor)}` : ""}</p></div>
        <div class="sede-tot"><span>Costo del mes</span><b>${money(k.costoTotal)}</b></div>
      </div>

      <div class="resumen-sede">
        <p>Durante ${_esc(mesLabel(mes))} se registraron <b>${k.nFallas}</b> correctivo(s) y se cerraron
        <b>${k.cerrados}</b>${a.total ? `, con un cumplimiento del plan preventivo del <b>${a.cumplimiento === null ? "—" : a.cumplimiento.toFixed(0) + "%"}</b>` : ""}.
        El costo del mes fue de <b>${money(k.costoTotal)}</b>${k.costoPorEstudiante !== null ? ` (${money(k.costoPorEstudiante)} por estudiante)` : ""}.
        ${nota ? _esc(nota.texto.charAt(0).toUpperCase() + nota.texto.slice(1)) + "." : ""}</p>
      </div>

      <h4>Indicadores de confiabilidad</h4>
      ${tablaIndicadoresCriticidad(k)}

      <div class="cols3">
        <div><h4>Cumplimiento del plan</h4>${a.total ? filaCumplimiento(a, s.nombre) : '<p class="mut">Sin plan asignado.</p>'}</div>
        <div><h4>Presupuesto de materiales</h4>${filaPresupuesto(p)}</div>
        <div><h4>Composición del costo</h4>${tablaCostos(k)}</div>
      </div>

      <h4>Actividades del mes (${acts.length})</h4>
      ${filas
        ? `<table class="mini act"><thead><tr><th>Código</th><th>Tipo</th><th>Trabajo</th><th class="c">Fecha</th><th class="c">Estado</th><th class="r">Costo</th></tr></thead><tbody>${filas}</tbody></table>`
        : '<p class="mut">Sin actividades registradas este mes.</p>'}

      <h4 style="margin-top:10px">Materiales y consumo de bodega</h4>
      ${resumenMaterialesHTML(acts)}
      ${pie}
    </section>`;
  }).join("");

  return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8">
<title>Reporte de gestión · ${_esc(mesLabel(mes))}</title>
<style>
@page { size: A4; margin: 12mm 11mm; }
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:'Helvetica Neue',Arial,sans-serif;color:#35383C;font-size:8.5pt;line-height:1.38}
.hdr{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #35383C;padding-bottom:7px;margin-bottom:10px}
.hdr h1{font-size:15pt;text-transform:uppercase;letter-spacing:.02em}
.hdr .sub{font-size:8.5pt;color:#787D85;margin-top:2px}
.marca{text-align:right;font-size:7.5pt;color:#787D85}
.marca b{display:block;font-size:11pt;color:#ED5B23;letter-spacing:.06em}
.marca img{max-height:38px;margin-bottom:3px}
h2{font-size:12pt;text-transform:uppercase;letter-spacing:.03em}
h3{font-size:9.5pt;text-transform:uppercase;letter-spacing:.05em;margin:12px 0 6px;padding-bottom:3px;border-bottom:1px solid #D8D4CB}
h4{font-size:7.5pt;text-transform:uppercase;letter-spacing:.05em;color:#787D85;margin-bottom:4px}
.mut{color:#8D939B;font-size:7.5pt}
.r{text-align:right}.c{text-align:center}
.res{display:grid;grid-template-columns:repeat(2,1fr);gap:10px;margin-bottom:10px}
.res div{border:1px solid #D8D4CB;border-radius:2px;padding:7px 10px}
.res span{display:block;font-size:7pt;text-transform:uppercase;letter-spacing:.05em;color:#8D939B}
.res b{font-size:17pt;line-height:1.1}
.cols2{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:9px}
.cols3{display:grid;grid-template-columns:1fr 1fr 1fr;gap:10px;margin-bottom:9px}
.cump{margin-bottom:7px}
.cump-h{display:flex;justify-content:space-between;font-size:7.5pt;margin-bottom:2px}
.cump-h span{font-weight:600}
.cump-d{font-size:6.5pt;color:#8D939B;display:block;margin-top:2px}
.stack{display:flex;width:100%;border-radius:2px;overflow:hidden;background:#E3E0D8}
.stack span{display:block;height:100%}
table{width:100%;border-collapse:collapse;font-size:7.5pt}
.mini td,.mini th{padding:2.5px 5px;border-bottom:1px solid #EFEDE8}
.mini th{background:#F2F0EB;text-align:left;font-size:6.8pt;text-transform:uppercase;letter-spacing:.04em;color:#787D85}
.act td{font-size:7pt}
.tot-r td{font-weight:bold;border-top:1px solid #D8D4CB;background:#F7F6F3}
.pt{display:inline-block;width:6px;height:6px;border-radius:50%;margin-right:5px}
.graf{border:1px solid #D8D4CB;border-radius:2px;padding:7px}
.sede{page-break-before:always;break-before:page}
.resumen p{font-size:8.4pt;line-height:1.5;text-align:justify;margin-bottom:9px}
.resumen-sede{border-left:3px solid #ED5B23;padding:2px 0 2px 9px;margin-bottom:9px}
.resumen-sede p{font-size:8pt;line-height:1.45;text-align:justify}
.sede-h{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:2px solid #ED5B23;padding-bottom:5px;margin-bottom:8px}
.sede-tot{text-align:right}
.sede-tot span{display:block;font-size:7pt;text-transform:uppercase;color:#8D939B;letter-spacing:.05em}
.sede-tot b{font-size:14pt;color:#ED5B23}
.pie{margin-top:12px;padding-top:6px;border-top:1px solid #D8D4CB;font-size:7pt;color:#8D939B;display:flex;justify-content:space-between}
</style></head><body>

<section class="pagina">
<div class="hdr">
  <div><h1>Reporte de gestión mensual</h1>
    <p class="sub">${_esc(mesLabel(mes))} · ${sedes.length} sede(s) · ${kpi.estudiantes} estudiantes</p></div>
  <div class="marca"><img src="${LOGO_ISE}" alt="IndustriaMe"><br><b>IndustriaMe</b>Gestión de mantenimiento<br>${_esc(fmtDate(new Date()))}</div>
</div>

<h3>1. Consolidado general</h3>

<div class="resumen"><p>${parrafoHTML}</p></div>

<div class="res">
  <div><span>Actividades del mes</span><b>${totalAct}</b><span class="mut">${ordMes.length} preventivas · ${solMes.length} correctivas · ${srvMes.length} servicios</span></div>
  <div><span>Gasto total de materiales</span><b style="color:#ED5B23">${money(glob.gastado)}</b><span class="mut">de ${money(glob.presupuesto)} presupuestados</span></div>
</div>

<div class="cols2">
  <div><h4>Indicadores de confiabilidad</h4>${tablaIndicadoresCriticidad(kpi)}</div>
  <div class="graf"><h4>Actividades por sede</h4>${graficaActividades}</div>
</div>

<div class="cols2">
  <div><h4>Cumplimiento del plan preventivo</h4>
    ${sedes.map((s) => { const a = avancePlan(data, [s.id], mes); return a.total ? filaCumplimiento(a, s.nombre) : ""; }).join("") ||
      '<p class="mut">Sin planes asignados.</p>'}
    <p class="mut">Global: ${avanceG.cumplimiento === null ? "—" : avanceG.cumplimiento.toFixed(0) + "% completado"} sobre ${avanceG.total} tareas.</p>
  </div>
  <div><h4>Presupuesto de materiales por sede</h4>
    ${glob.porSede.map((p) => filaPresupuesto(p)).join("")}
  </div>
</div>

<div class="cols2">
  <div><h4>Composición del costo</h4>${tablaCostos(kpi)}</div>
  <div class="graf"><h4>Costo por estudiante · últimos meses</h4>
    ${svgLinea(serie, { w: 460, h: 125, fmt: (v) => "$" + Number(v).toFixed(2) })}</div>
</div>

<h3>2. Desglose por sede</h3>
<p class="mut">Cada sede se presenta en su propia página con su resumen, indicadores, cumplimiento, presupuesto, actividades y materiales del mes.</p>
${pie}
</section>

${seccionesSede}
</body></html>`;
}

/* ============================================================================
   15f. REPORTES · Impresión de órdenes de trabajo en A4
   ========================================================================= */

/* Tiempo a mostrar: real si ya cerró, estimado si aún no. */
function tiempoActividad(a) {
  if (a.tipo === "servicio") return { txt: "Según proveedor", real: false };
  if (a.fechaCompletada && a.fecha) {
    const d = horasEntre(a.fecha, a.hora, a.fechaCompletada, a.horaCompletada) / 24;
    if (d > 0) return { txt: duracionTexto(d), real: true };
  }
  if (a.duracionValor) {
    const u = DURACION_UNIDADES.find(([v]) => v === a.duracionUnidad)?.[1] || a.duracionUnidad;
    return { txt: `${a.duracionValor} ${u}`, real: false };
  }
  // Correctivo abierto: lo útil es cuánto lleva esperando
  if (a.fecha && !a.fechaCompletada) {
    const d = horasEntre(a.fecha, a.hora, fmtDate(new Date()), fmtHora(new Date())) / 24;
    if (d > 0) return { txt: `${duracionTexto(d)} abierta`, real: false };
  }
  return { txt: "—", real: false };
}

/* Costo de un servicio: manda el valor con el que el cliente aprobó.
   Un servicio rechazado no cuesta nada. */
const costoServicio = (s) =>
  ["rechazada", "por_aprobar", "por_definir"].includes(s.estado) ? 0
    : Number(s.presupuestoAprobado ?? s.presupuesto) || 0;

const costoActividadBase = (a) =>
  a.tipo === "servicio" ? costoServicio(a) : costoConsumos(a);

/* Checklist ejecutado, para el parte de trabajo impreso.
   Los pasos sin llenar quedan con línea para completar a mano en campo. */
function checklistHTML(items) {
  if (!items || items.length === 0) return "";
  const e = (v) => String(v ?? "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));

  const filas = items.map((p) => {
    if (p.tipo === "texto") return `<tr><td colspan="2" class="p-txt"><b>${e(p.texto)}</b></td></tr>`;

    let val = "";
    if (p.tipo === "check") {
      val = p.valor ? "☑" : "☐";
    } else if (p.tipo === "numero") {
      val = (p.valor === "" || p.valor == null)
        ? `_______ ${e(p.unidad || "")}`
        : `<b>${e(p.valor)} ${e(p.unidad || "")}</b>`;
    } else if (p.tipo === "validacion") {
      val = p.valor === "si" ? "<b>SÍ</b> / No" : p.valor === "no" ? "Sí / <b>NO</b>" : "Sí / No";
    } else if (p.tipo === "estado") {
      const m = { bueno: "Bueno", alarma: "Alarma", malo: "Malo" };
      val = ESTADO_PASO_IDS.map((k) => (p.valor === k ? `<b>${m[k]}</b>` : m[k])).join(" / ");
    }
    const pre = p.tipo === "check" ? `${val} ` : "";
    const post = p.tipo === "check" ? "" : `<td class="p-val">${val}</td>`;
    return `<tr><td class="p-lbl">${pre}${e(p.texto)}</td>${post || '<td></td>'}</tr>`;
  }).join("");

  return `<div class="blk"><h4>Procedimiento</h4><table class="chk"><tbody>${filas}</tbody></table></div>`;
}

/* Documento HTML autónomo en A4 listo para imprimir o guardar como PDF. */
/* El logo se referencia por su URL final, la que Vite genera al compilar.
   Dentro de las plantillas HTML no se puede usar el import directamente. */
const LOGO_REPORTE = logoCliente;   // logo del cliente (Innova Schools)
const LOGO_ISE = logoISE;           // logo propio, encabeza el reporte de gestión

/* ============================================================================
   GENERACIÓN DE PDF
   ----------------------------------------------------------------------------
   El documento HTML se renderiza fuera de pantalla, se convierte a imagen y se
   reparte en páginas A4. Es la vía que permite entregar un archivo PDF real,
   en lugar de depender del diálogo de impresión del navegador.
========================================================================== */
async function generarPDF(html, { onProgreso } = {}) {
  const contenedor = document.createElement("div");
  // Fuera de la vista pero con ancho real de A4, para que el diseño no se deforme
  contenedor.style.cssText =
    "position:fixed;left:-10000px;top:0;width:794px;background:#fff;z-index:-1;";
  contenedor.innerHTML = html.replace(/<!DOCTYPE[\s\S]*?<body>/i, "").replace(/<\/body>[\s\S]*$/i, "");

  // Los estilos del documento se copian aparte
  const estilos = (html.match(/<style>([\s\S]*?)<\/style>/i) || [])[1] || "";
  const tag = document.createElement("style");
  tag.textContent = estilos;
  contenedor.prepend(tag);
  document.body.appendChild(contenedor);

  try {
    onProgreso?.("Preparando el documento…");
    // Esperar a que las fotos terminen de cargar antes de capturar
    const imgs = [...contenedor.querySelectorAll("img")];
    await Promise.all(imgs.map((img) => (img.complete ? null : new Promise((r) => {
      img.onload = r; img.onerror = r;
    }))));
    await new Promise((r) => setTimeout(r, 120));

    onProgreso?.("Dibujando las páginas…");

    const pdf = new jsPDF({ unit: "mm", format: "a4", orientation: "portrait" });
    const anchoPag = pdf.internal.pageSize.getWidth();
    const altoPag = pdf.internal.pageSize.getHeight();
    const margen = 8;
    const anchoUtil = anchoPag - margen * 2;
    let pagina = 0;

    // Pone en una hoja nueva la franja [y0, y1) (en px del lienzo)
    const ponerHoja = (lienzo, y0, y1) => {
      const alto = Math.round(y1 - y0);
      if (alto < 4) return;   // resto de redondeo: no abre otra hoja
      const trozo = document.createElement("canvas");
      trozo.width = lienzo.width;
      trozo.height = alto;
      trozo.getContext("2d").drawImage(lienzo, 0, Math.round(y0), lienzo.width, alto, 0, 0, lienzo.width, alto);
      if (pagina > 0) pdf.addPage();
      pdf.addImage(trozo.toDataURL("image/jpeg", 0.88), "JPEG",
        margen, margen, anchoUtil, (alto * anchoUtil) / lienzo.width);
      pagina++;
      onProgreso?.(`Página ${pagina}…`);
    };

    /* Captura un bloque y lo reparte en hojas. html2canvas ignora los saltos
       de página del CSS, así que:
       - los cortes entre hojas se calculan antes, subiéndolos al inicio de
         lo que no debe partirse (fotos, filas, firmas) si cabe en una hoja;
       - los navegadores no dibujan lienzos muy altos (con muchas órdenes las
         hojas salían en negro), así que un bloque largo se captura en tramos
         de hasta 4 hojas y cada tramo se corta en sus hojas. */
    const ESCALA = 2;
    const ENTERO = ".det, .entero";   // una orden completa: se pasa entera a la hoja siguiente
    const NO_CORTAR = ".nocorte, figure, tr, .rep, .firma, .dl, h3, h4";
    const capturar = async (el) => {
      const ancho = el.offsetWidth;
      const altoTotal = el.scrollHeight;
      const hojaCss = (altoPag - margen * 2) * (ancho / anchoUtil);
      const arriba = el.getBoundingClientRect().top;
      const medir = (sel) => [...el.querySelectorAll(sel)].map((n) => {
        const r = n.getBoundingClientRect();
        return [r.top - arriba, r.bottom - arriba];
      }).filter(([t, b]) => b - t > 0 && b - t < hojaCss * 0.95);
      const enlaces = [...el.querySelectorAll("a.adj")].map((n) => {
        const r = n.getBoundingClientRect();
        return { x: r.left - el.getBoundingClientRect().left, y: r.top - arriba, w: r.width, h: r.height, url: n.getAttribute("href") };
      });
      const enlazar = (j) => {
        const f = anchoUtil / ancho;
        enlaces.filter((l) => l.y >= cortes[j] && l.y < cortes[j + 1])
          .forEach((l) => pdf.link(margen + l.x * f, margen + (l.y - cortes[j]) * f, l.w * f, l.h * f, { url: l.url }));
      };
      const enteros = medir(ENTERO);
      const bloques = medir(NO_CORTAR);
      const cortes = [0];
      while (altoTotal - cortes[cortes.length - 1] > hojaCss) {
        const y = cortes[cortes.length - 1];
        let fin = y + hojaCss;
        // Primero se intenta no partir una orden: el corte sube a su inicio
        const ordenes = enteros.filter(([t, b]) => t < fin && b > fin && t > y + 2);
        if (ordenes.length) fin = Math.min(...ordenes.map(([t]) => t));
        else {
          // Orden más alta que una hoja: al menos no partir fotos, filas ni firmas
          const chocan = bloques.filter(([t, b]) => t < fin && b > fin && t > y + hojaCss * 0.25);
          if (chocan.length) fin = Math.min(...chocan.map(([t]) => t));
        }
        cortes.push(Math.floor(fin));
      }
      cortes.push(altoTotal);
      const opciones = { scale: ESCALA, useCORS: true, backgroundColor: "#ffffff", logging: false };
      const hojas = cortes.length - 1;
      if (hojas <= 4) {
        const lienzo = await html2canvas(el, opciones);
        const s = lienzo.width / ancho;
        for (let j = 0; j < hojas; j++) {
          ponerHoja(lienzo, cortes[j] * s, Math.min(cortes[j + 1] * s, lienzo.height));
          enlazar(j);
        }
        return;
      }
      /* Ventana de un tramo: un contenedor del alto del tramo que recorta, con
         el bloque desplazado hacia arriba; luego todo vuelve a su lugar. */
      const ventana = document.createElement("div");
      ventana.style.cssText = `position:relative;overflow:hidden;width:${ancho}px;background:#fff;`;
      el.parentNode.insertBefore(ventana, el);
      ventana.appendChild(el);
      const margenAntes = el.style.marginTop;
      try {
        for (let k = 0; k < hojas; k += 4) {
          const ini = cortes[k];
          const fin = cortes[Math.min(k + 4, hojas)];
          ventana.style.height = `${fin - ini}px`;
          el.style.marginTop = `${-ini}px`;
          const lienzo = await html2canvas(ventana, opciones);
          const s = lienzo.width / ancho;
          for (let j = k; j < Math.min(k + 4, hojas); j++) {
            ponerHoja(lienzo, (cortes[j] - ini) * s, Math.min((cortes[j + 1] - ini) * s, lienzo.height));
            enlazar(j);
          }
        }
      } finally {
        el.style.marginTop = margenAntes;
        ventana.parentNode.insertBefore(el, ventana);
        ventana.remove();
      }
    };

    // Si el documento marca secciones, cada una empieza en su propia hoja
    const secciones = [...contenedor.querySelectorAll(".pagina")];
    if (secciones.length) {
      for (const sec of secciones) await capturar(sec);
    } else {
      // El contenedor está fijo fuera de pantalla: se captura su contenido
      const interior = document.createElement("div");
      while (contenedor.firstChild) interior.appendChild(contenedor.firstChild);
      contenedor.appendChild(interior);
      await capturar(interior);
    }

    return pdf.output("blob");
  } finally {
    document.body.removeChild(contenedor);
  }
}

/* Reporte de monitoreo: una sección por sede (cada una arranca en su hoja),
   con las variables completas por ubicación y plan, y los meses agrupados o
   desplegados según lo que el usuario dejó abierto en pantalla. */
function construirReporteMonitoreoHTML(titulo, bloques, mesesAbiertos) {
  const esc = (v) => String(v ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const emitido = `${fmtDate(new Date())} ${fmtHora(new Date())}`;
  const fmt = (iso) => (iso ? iso.split("-").reverse().join("/") : "");

  const cabecera = (sub) => `<div class="hdr">
    <div><h1>Monitoreo de condición</h1><p class="sub">${esc(sub)}</p></div>
    <div class="marca"><img src="${LOGO_REPORTE}" alt="Innova Schools"><br><b>IndustriaMe</b>Gestión de mantenimiento<br>${esc(emitido)}</div>
  </div>`;

  const secciones = bloques.map((b) => {
    const columnas = columnasMonitoreo(b.fechas, mesesAbiertos);
    const nCols = columnas.length + 1;
    const cuerpo = b.ubicaciones.map((u) => {
      const cabU = b.ubicaciones.length > 1 ? `<tr><td colspan="${nCols}" class="ubi">${esc(u.label)}</td></tr>` : "";
      return cabU + Object.entries(u.porPlan).map(([plan, vars]) => {
        const cab = `<tr><td colspan="${nCols}" class="grp">${esc(plan)} <span class="mut">· ${vars.length} variable(s)</span></td></tr>`;
        return cab + vars.map((v) => {
          const [etq, resto] = partesVariable(v.texto);
          const celdas = columnas.map((c) => {
            const d = celdaMonitoreo(v, c);
            if (!d) return `<td class="c mut">·</td>`;
            if (v.tipo === "numero") {
              const dl = d.delta !== null && d.delta !== undefined
                ? `<br><span class="dl" style="color:${d.delta >= 0 ? "#2E7D5B" : "#C1442D"}">${d.delta >= 0 ? "+" : ""}${esc(d.delta)}</span>` : "";
              return `<td class="c"><b>${esc(d.valor)}</b>${dl}</td>`;
            }
            const et = etiquetaMonitoreo(v.tipo, d.valor);
            return `<td class="c" style="color:${et.color};font-weight:700">${esc(et.txt)}</td>`;
          }).join("");
          return `<tr><td class="v">${etq ? `<b>${esc(etq)}</b> ` : ""}${esc(resto)}${v.unidad ? ` <span class="mut">(${esc(v.unidad)})</span>` : ""}</td>${celdas}</tr>`;
        }).join("");
      }).join("");
    }).join("");
    const ultima = b.fechas[b.fechas.length - 1];
    return `<section class="pagina">
      ${cabecera(`${titulo} · ${emitido.slice(0, 10)}`)}
      <div class="sede"><h2>${esc(b.sede.nombre)}</h2><span>${b.nVariables} variable(s)${ultima ? ` · última lectura ${fmt(ultima)}` : ""}</span></div>
      <table>
        <thead><tr><th class="vh">Variable</th>${columnas.map((c) => `<th class="c">${esc(c.label)}</th>`).join("")}</tr></thead>
        <tbody>${cuerpo || `<tr><td colspan="${nCols}" class="c">Sin lecturas</td></tr>`}</tbody>
      </table>
      <div class="pie"><span>IndustriaMe S.A.S. · Reporte de monitoreo · ${esc(b.sede.nombre)}</span><span>Generado el ${esc(emitido)}</span></div>
    </section>`;
  }).join("");

  return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8">
<title>Monitoreo · ${esc(titulo)}</title>
<style>
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:'Helvetica Neue',Arial,sans-serif;color:#35383C;font-size:8pt;line-height:1.3}
.pagina{padding:4px 2px 8px}
.hdr{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #35383C;padding-bottom:6px;margin-bottom:8px}
.hdr h1{font-size:12pt;letter-spacing:.02em;text-transform:uppercase}
.hdr .sub{font-size:7.5pt;color:#787D85;margin-top:2px}
.hdr .marca{text-align:right;font-size:7.5pt;color:#787D85}
.hdr .marca b{display:block;font-size:10pt;color:#ED5B23;letter-spacing:.06em}
.marca img{max-height:26px;margin-bottom:2px}
.sede{display:flex;justify-content:space-between;align-items:baseline;border-left:3px solid #ED5B23;padding:3px 8px;margin-bottom:6px;background:#FAF8F4}
.sede h2{font-size:11pt}
.sede span{font-size:7pt;color:#787D85}
table{width:100%;border-collapse:collapse;font-size:7.5pt}
thead th{background:#35383C;color:#fff;padding:4px 3px;font-size:6.8pt;text-transform:uppercase;white-space:nowrap}
thead th.vh{text-align:left;width:46%}
tbody td{padding:3px 4px;border-bottom:1px solid #E3E0D8;vertical-align:middle}
td.v{line-height:1.3}
td.grp{background:#F2EFE9;font-weight:700;font-size:7.5pt;padding:4px}
td.ubi{background:#35383C;color:#fff;font-weight:700;font-size:7.5pt;padding:4px}
.c{text-align:center}
.mut{color:#8D939B;font-weight:400}
.dl{font-size:6pt}
.pie{margin-top:8px;padding-top:5px;border-top:1px solid #D8D4CB;font-size:6.5pt;color:#8D939B;display:flex;justify-content:space-between}
.nota{margin-top:6px;color:#8D939B;font-size:6.8pt}
</style></head><body>
${secciones || `<section class="pagina">${cabecera(titulo)}<p>Sin lecturas.</p></section>`}
</body></html>`;
}

/* Registro fotográfico de los PDF: todas las fotos en una cuadrícula
   compacta, varias por fila según cuántas haya, para verlas de una sola vez.
   Cada foto conserva su proporción dentro de una caja de alto fijo (sin
   object-fit, que html2canvas no respeta). Requiere FOTOS_CSS en el documento. */
function listaFotos(item) {
  return [
    ...fotosSolicitudDe(item).map((src, i, arr) => ({ src, pie: `Reportado por el solicitante${arr.length > 1 ? ` ${i + 1}` : ""}` })),
    ...fotosDe(item).map((src, i, arr) => ({ src, pie: `Evidencia del técnico${arr.length > 1 ? ` ${i + 1}` : ""}` })),
  ];
}
function cuadriculaFotos(fotos) {
  const cols = fotos.length <= 2 ? 2 : fotos.length === 3 ? 3 : 4;
  const alto = { 2: 210, 3: 160, 4: 125 }[cols];
  const esc = (v) => String(v ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c]));
  const celdas = fotos.map((f) => `<figure><div class="caja" style="height:${alto}px"><img src="${esc(f.src)}" style="max-height:${alto}px"></div><figcaption>${esc(f.pie)}</figcaption></figure>`).join("");
  return `<div class="fotos" style="grid-template-columns:repeat(${cols},minmax(0,1fr))">${celdas}</div>`;
}
const FOTOS_CSS = `.fotos{display:grid;gap:6px}
.fotos figure{margin:0;min-width:0;border:1px solid #D8D4CB;border-radius:2px;padding:3px;background:#FAF8F4}
.fotos .caja{display:flex;align-items:center;justify-content:center}
.fotos img{display:block;max-width:100%;width:auto;height:auto}
.fotos figcaption{font-size:6.8pt;color:#8D939B;margin-top:2px;text-align:center}`;

function construirReporteHTML(items, data, meta, { valorDe, sinValores = false, sinTiempo = false, secciones = SECCIONES_TODAS, omitirVacias = false } = {}) {
  // Valor de cada orden: por defecto lo consumido; la tabla de Actividades pasa el valor total.
  // sinValores (técnico): ninguna cifra de costo
  const costoActividad = sinValores ? () => 0 : (valorDe || costoActividadBase);
  const esc = (v) => String(v ?? "").replace(/[&<>]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;" }[c]));

  const filas = items.map((a, i) => {
    const t = tiempoActividad(a);
    const costo = costoActividad(a);
    return `<tr>
      <td class="c">${i + 1}</td>
      <td><b>${esc(a.codigo)}</b><br><span class="mut">${esc(tipoMeta(a.tipo).label)}</span></td>
      <td>${esc(sedeNombre(data.sedes, a.sedeId))}</td>
      <td>${esc(a.tarea)}<br><span class="mut">${esc(ubicacionTexto(data.sedes, a))}</span></td>
      <td class="c">${esc(a.fechaProgramada || "—")}${a.fechaCompletada ? `<br><span class="mut">fin: ${esc(a.fechaCompletada)}</span>` : ""}</td>
      <td class="c">${esc(t.txt)}<br><span class="mut">${t.real ? "real" : "estimado"}</span></td>
      <td class="r">${costo > 0 ? money(costo) : "—"}</td>
      <td class="c">${esc(ESTADOS[a.estado]?.label || a.estado)}</td>
    </tr>`;
  }).join("");

  const pie = `<div class="pie"><span>IndustriaMe S.A.S. · ${esc(meta.subtitulo)}</span><span>Generado el ${esc(meta.emitido)}</span></div>`;
  const referencia = referenciasDe(data);
  const dinero = (v) => (sinValores ? "" : money(v));
  const cuando = (f, h) => (f ? `${fmtDMY(f)}${h ? ` ${h}` : ""}` : "—");
  // Fotos en dos columnas, como en la ficha de la orden
  const cajaFotos = (titulo, fotos, alto) => `<div class="box"><h4>${titulo}</h4>${fotos.length
    ? `<div class="fotos" style="grid-template-columns:repeat(2,minmax(0,1fr))">${fotos.map((src) => `<figure><div class="caja" style="height:${alto}px"><img src="${esc(src)}" style="max-height:${alto}px"></div></figure>`).join("")}</div>`
    : '<p class="vacio">Sin fotos</p>'}</div>`;
  // Materiales usados o planificados y servicios de la orden, con su valor
  const filasMatServ = (a) => {
    const filas = [];
    (a.consumos || []).forEach((c) => filas.push([c.nombre, `${c.cantidad} ${c.unidad || "u"}`, c.cantidad * c.costoUnitario]));
    (a.estado === "completada" ? [] : (a.necesidades || [])).filter((n) => !n.consumido && !n.noRequerido && !["cancelado", "usado"].includes(n.estado)).forEach((n) => {
      const valorPagado = ["comprado", "entregado"].includes(n.estado) && Number(n.valorCompra) > 0 ? Number(n.valorCompra) : referencia(n).unit * (Number(n.cantidad) || 0);
      filas.push([n.nombre, `${n.cantidad} ${n.unidad || "u"}`, valorPagado]);
    });
    (a.materiales || []).forEach((m) => filas.push([m.nombre, `${m.cantidad} ${m.unidad || "u"}`, m.cantidad * (m.costoUnitario || 0)]));
    (a.serviciosReq || []).filter((l) => l.estado !== "rechazada").forEach((l) => filas.push([`SERVICIO: ${l.tipo} · ${l.detalle}`, `${l.cantidad} ${l.unidad || "u"}`, totalLinea(l)]));
    return filas;
  };
  const detalles = items.map((a) => {
    const esPrev = a.tipo === "preventivo";
    const costo = costoActividad(a);
    const mat = filasMatServ(a);
    const color = tipoMeta(a.tipo).color;
    const colorEstado = ESTADOS[a.estado]?.color || "#8D939B";
    const registro = registroHTML(a.observaciones, esc, sinTiempo);
    // Una sección vacía se omite si así se pidió; el resto sale con su aviso de "sin ..."
    const verProc = secciones.checklist && (!omitirVacias || (a.checklist || []).length > 0);
    const verBit = secciones.bitacora && (!omitirVacias || !!registro);
    const verMat = secciones.materiales && (!omitirVacias || mat.length > 0);
    const izquierda = esPrev
      ? `<div class="box"><div class="plan"><b>${esc(a.tarea)}</b>${a.frecuencia ? `<span>Frecuencia: ${esc(a.frecuencia)}</span>` : ""}</div>
           ${a.categoria ? `<p class="mut">${esc(a.categoria)}</p>` : ""}
           ${verProc ? ((a.checklist || []).length ? checklistHTML(a.checklist) : '<p class="vacio">Sin procedimiento</p>') : ""}</div>`
      : `<div class="box"><h4>Descripción de la solicitud</h4><p class="desc">${esc(a.tarea || a.descripcion || "")}</p></div>`;
    return `<div class="det">
      <div class="top">
        <div class="sol">${esPrev ? "Orden" : "Solicitud"}: <b>${esc(a.codigo)}</b></div>
        <div class="tipo">Tipo: <span class="tag" style="background:${color}">${esc(tipoMeta(a.tipo).label)}</span></div>
        <div class="estado" style="background:${colorEstado}">${esc(ESTADOS[a.estado]?.label || a.estado)}</div>
      </div>
      <div class="sede-fila">
        <div><b class="sede">${esc(sedeNombre(data.sedes, a.sedeId))}</b> <span class="arbol">${esc(ubicacionTexto(data.sedes, a).split(" · ").slice(0, -1).join(" · "))}</span></div>
        ${esPrev ? "" : `<div class="arbol">Fecha solicitud: ${esc(cuando(a.fecha, a.hora))}</div>`}
      </div>
      <div class="cols" style="${secciones.fotos ? "" : "grid-template-columns:1fr"}">
        <div class="col">
          ${izquierda}
          <div class="box datos">
            <div><span>Responsable:</span> ${esc(a.tecnicoId ? usuarioNombre(data.usuarios, a.tecnicoId) : "—")}</div>
            <div><span>Fecha programada:</span> ${esc(cuando(a.fechaProgramada))}</div>
            <div><span>Fecha finalizada:</span> ${esc(cuando(a.fechaCompletada, a.horaCompletada))}</div>
            ${minutosTrabajadosDe(a) > 0 && !sinTiempo ? `<div><span>Tiempo trabajado:</span> ${esc(fmtMin(minutosTrabajadosDe(a)))}</div>` : ""}
          </div>
          ${verBit ? `<div class="box"><h4>Bitácora trabajos</h4>${registro || '<p class="vacio">Sin anotaciones</p>'}</div>` : ""}
          ${adjuntosDe(a).length ? `<div class="box"><h4>Informes adjuntos</h4>${adjuntosDe(a).map((x) => `<a class="adj" href="${esc(x.url).replace(/"/g, "&quot;")}">${esc(x.nombre || "Informe.pdf")}</a>`).join("")}</div>` : ""}
          ${verMat ? `<div class="box"><h4 class="mat-h"><span>Materiales / servicios</span>${sinValores ? "" : `<span>Total: ${money(costo)}</span>`}</h4>
            ${mat.length ? `<table class="mat"><tbody>${mat.map(([n, c, v]) => `<tr><td>${esc(n)}</td><td class="c">${esc(c)}</td>${sinValores ? "" : `<td class="r">${esc(dinero(v))}</td>`}</tr>`).join("")}</tbody></table>` : '<p class="vacio">Sin materiales ni servicios</p>'}</div>` : ""}
        </div>
        ${secciones.fotos ? `<div class="col">
          ${cajaFotos("Fotos del solicitante", fotosSolicitudDe(a), 120)}
          ${cajaFotos("Evidencia del técnico", fotosDe(a), 110)}
        </div>` : ""}
      </div>
    </div>`;
  }).join("");

  const totalCosto = items.reduce((s, a) => s + costoActividad(a), 0);

  return `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8">
<title>${esc(meta.titulo)}</title>
<style>
@page { size: A4; margin: 14mm 12mm; }
*{box-sizing:border-box;margin:0;padding:0}
body{font-family:'Helvetica Neue',Arial,sans-serif;color:#35383C;font-size:9.5pt;line-height:1.45}
.hdr{display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #35383C;padding-bottom:8px;margin-bottom:12px}
.hdr h1{font-size:15pt;letter-spacing:.02em;text-transform:uppercase}
.hdr .sub{font-size:8.5pt;color:#787D85;margin-top:2px}
.hdr .marca{text-align:right;font-size:8.5pt;color:#787D85}
.hdr .marca b{display:block;font-size:12pt;color:#ED5B23;letter-spacing:.06em}
.resumen{margin-bottom:16px}
h2{font-size:10.5pt;text-transform:uppercase;letter-spacing:.05em;margin:14px 0 6px;padding-bottom:3px;border-bottom:1px solid #D8D4CB}
table{width:100%;border-collapse:collapse;font-size:8.5pt}
thead th{background:#35383C;color:#fff;text-align:left;padding:5px 6px;font-size:8pt;text-transform:uppercase;letter-spacing:.04em}
tbody td{padding:5px 6px;border-bottom:1px solid #E3E0D8;vertical-align:top}
tbody tr:nth-child(even){background:#F7F6F3}
.c{text-align:center}.r{text-align:right}
.mut{color:#8D939B;font-size:7.5pt}
.tot{display:flex;justify-content:space-between;padding:6px;background:#F2F0EB;font-weight:bold;font-size:9pt;margin-top:4px}
.adj{display:block;color:#3B6EA5;text-decoration:underline;font-size:7.5pt;word-break:break-all}
.det{border:1px solid #D8D4CB;border-radius:2px;padding:10px 12px;margin-bottom:10px;page-break-inside:avoid;break-inside:avoid}
.det-h{display:flex;justify-content:space-between;align-items:center;margin-bottom:5px}
.tag{color:#fff;font-size:7.5pt;padding:2px 6px;border-radius:2px;text-transform:uppercase;letter-spacing:.05em}
.cod{margin-left:6px;font-size:10pt}
.est{font-size:8pt;color:#787D85;text-transform:uppercase;letter-spacing:.04em}
.det h3{font-size:11pt;margin-bottom:2px}
.ubi{color:#787D85;font-size:8.5pt;margin-bottom:8px}
.grid{display:grid;grid-template-columns:repeat(3,1fr);gap:4px 12px;margin-bottom:8px}
.dl{font-size:8.5pt;border-bottom:1px dotted #E3E0D8;padding-bottom:2px}
.dl span{color:#8D939B;display:block;font-size:7.5pt;text-transform:uppercase;letter-spacing:.04em}
.blk{margin-top:7px}
.blk h4{font-size:8pt;text-transform:uppercase;letter-spacing:.05em;color:#787D85;margin-bottom:3px}
.blk p,.blk pre{font-size:8.5pt;white-space:pre-wrap;font-family:inherit}
.mini td{padding:3px 5px;border-bottom:1px solid #EFEDE8;font-size:8pt}
${REG_CSS}
.chk{width:100%;border-collapse:collapse}
.chk td{padding:2.5px 4px;border-bottom:1px solid #F0EEE9;font-size:8pt;vertical-align:top}
.chk .p-txt{padding-top:6px;border-bottom:none;font-size:8.3pt}
.chk .p-lbl{width:70%}
.chk .p-val{width:30%;text-align:right;white-space:nowrap}
.rep{border-left:2px solid #D9A441;padding:2px 0 2px 7px;margin-bottom:4px;font-size:8pt}
.rep .mut{color:#8D939B;font-size:7.5pt}
${FOTOS_CSS}
.marca img{max-height:34px;margin-bottom:3px}
.firma{display:flex;gap:30px;margin-top:14px;padding-top:6px}
.firma div{flex:1;text-align:center}
.firma span{display:block;border-bottom:1px solid #8D939B;height:22px}
.firma p{font-size:7.5pt;color:#8D939B;margin-top:3px;text-transform:uppercase;letter-spacing:.04em}
.pie{margin-top:14px;padding-top:6px;border-top:1px solid #D8D4CB;font-size:7.5pt;color:#8D939B;display:flex;justify-content:space-between}
/* Resumen compacto */
.res{font-size:7.5pt;line-height:1.2}
.res thead th{padding:2px 3px;font-size:6.8pt}
.res tbody td{padding:1.5px 3px}
.res .mut{font-size:6.5pt}
.det{margin-bottom:8px}
@media print{ .det{page-break-inside:avoid} }
/* Ficha de la orden: encabezado, dos columnas (datos | fotos) */
.det .top{display:flex;justify-content:space-between;align-items:center;gap:8px;margin-bottom:4px}
.det .sol{font-size:11pt}.det .sol b{font-size:12pt}
.det .tipo{font-size:9pt}
.det .estado{color:#fff;font-weight:bold;font-size:8.5pt;padding:0 12px;min-width:90px;height:22px;line-height:22px;text-align:center}
.det .tipo .tag{display:inline-block;height:20px;line-height:20px;padding:0 10px;text-align:center;vertical-align:middle}
.hdr .ise img{max-height:34px;display:block}
.hdr .ise span{display:block;font-size:8.5pt;color:#787D85;margin:2px 0 6px}
.det .sede-fila{display:flex;justify-content:space-between;align-items:baseline;gap:8px;margin-bottom:6px;border-bottom:1px solid #E3E0D8;padding-bottom:4px}
.det .sede{font-size:11pt}.det .arbol{color:#787D85;font-size:8pt}
.det .cols{display:grid;grid-template-columns:1.15fr 1fr;gap:6px;align-items:start}
.det .col{display:flex;flex-direction:column;gap:6px;min-width:0}
.det .box{border:1px dashed #8D939B;padding:5px 7px}
.det .box h4{font-size:8.5pt;text-transform:uppercase;letter-spacing:.03em;margin-bottom:3px;color:#35383C}
.det .box .desc{font-size:9pt;white-space:pre-wrap}
.det .box .vacio{font-size:7.5pt;color:#8D939B}
.det .plan{display:flex;justify-content:space-between;gap:8px;font-size:10pt}
.det .datos div{font-size:8.5pt}.det .datos span{color:#787D85}
.det .mat-h{display:flex;justify-content:space-between}
.det .mat{width:100%;border-collapse:collapse}
.det .mat td{padding:1px 3px;font-size:7.8pt;border-bottom:1px solid #EFEDE8;vertical-align:top}
.det .box .reg{margin:0}
.det .mat td.c{width:22%;white-space:nowrap}.det .mat td.r{width:20%;text-align:right;white-space:nowrap}
</style></head><body>
<div class="hdr">
  <div><div class="ise"><img src="${LOGO_ISE}" alt="IndustriaMe"><span>Gestión de mantenimiento</span></div><h1>${esc(meta.titulo)}</h1><p class="sub">${esc(meta.subtitulo)}</p></div>
  <div class="marca"><img src="${LOGO_REPORTE}" alt="Innova Schools"><br>${esc(meta.emitido)}</div>
</div>

<div class="resumen">
  <h2>1. Resumen de órdenes (${items.length})</h2>
  <table class="res">
    <thead><tr><th class="c">#</th><th>Orden</th><th>Sede</th><th>Descripción del trabajo</th><th class="c">Programada</th><th class="c">Tiempo</th><th class="r">Costo</th><th class="c">Estado</th></tr></thead>
    <tbody>${filas || '<tr><td colspan="8" class="c">Sin órdenes seleccionadas</td></tr>'}</tbody>
  </table>
  ${totalCosto > 0 ? `<div class="tot"><span>Costo total del reporte</span><span>${money(totalCosto)}</span></div>` : ""}
</div>

<h2>2. Detalle de cada orden</h2>
${detalles || "<p>Sin detalle.</p>"}
${pie}
</body></html>`;
}

/* Imprime el documento en un iframe oculto: no requiere ventanas emergentes.
   Desde el diálogo del navegador se puede elegir "Guardar como PDF". */
/* Imprime/gena PDF de un documento HTML. Se intenta en este orden:
   1) pestaña nueva (la vía más confiable: el navegador la trata como
      navegación normal, no como popup, y siempre permite imprimir)
   2) iframe oculto (respaldo si el navegador bloqueó la pestaña)
   3) descarga directa del archivo (nunca falla; el usuario lo abre e imprime)
   Devuelve qué vía usó, para poder avisarle al usuario si tocó el respaldo. */
function imprimirHTML(html, nombreRespaldo = "reporte.html") {
  try {
    const ventana = window.open("", "_blank");
    if (ventana && !ventana.closed) {
      ventana.document.open();
      ventana.document.write(html);
      ventana.document.close();
      setTimeout(() => {
        try { ventana.focus(); ventana.print(); } catch (e) { /* el usuario aún puede imprimir manualmente desde la pestaña */ }
      }, 350);
      return "ventana";
    }
  } catch (e) { console.error("No se pudo abrir la pestaña de impresión", e); }

  try {
    const marco = document.createElement("iframe");
    marco.style.cssText = "position:fixed;right:0;bottom:0;width:0;height:0;border:0;";
    document.body.appendChild(marco);
    marco.srcdoc = html;
    marco.onload = () => {
      try { marco.contentWindow.focus(); marco.contentWindow.print(); }
      catch (e) { console.error(e); }
      setTimeout(() => document.body.removeChild(marco), 1000);
    };
    return "iframe";
  } catch (e) {
    console.error("No se pudo preparar la impresión, se intenta descargar el archivo", e);
    try {
      descargarHTML(html, nombreRespaldo);
      return "descarga";
    } catch (e2) {
      console.error("Tampoco se pudo descargar automáticamente", e2);
      return "fallo";
    }
  }
}

function descargarHTML(html, nombre) {
  const url = URL.createObjectURL(new Blob([html], { type: "text/html;charset=utf-8" }));
  const a = document.createElement("a");
  a.href = url; a.download = nombre;
  document.body.appendChild(a); a.click(); document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

/* ============================================================================
   16. ADMIN · Usuarios  (rol = tipo = permiso, todo en un solo campo)
   ========================================================================= */

function FormUsuario({ initial, sedes, onSave, onClose }) {
  const [nombre, setNombre] = useState(initial?.nombre || "");
  const [rol, setRol] = useState(initial?.rol || "solicitante");
  const [clave, setClave] = useState(initial?.clave || "");
  const [showClave, setShowClave] = useState(false);
  const [sedeIds, setSedeIds] = useState(initial?.sedeIds || []);

  const modoSedes = ROLES[rol].sedes; // 'una' | 'varias' | 'todas'
  const cambiarRol = (r) => { setRol(r); setSedeIds(ROLES[r].sedes === "todas" ? [] : sedeIds.slice(0, ROLES[r].sedes === "una" ? 1 : undefined)); };
  const toggleSede = (id) =>
    setSedeIds((p) => (modoSedes === "una" ? [id] : p.includes(id) ? p.filter((x) => x !== id) : [...p, id]));

  const valido = nombre.trim() && clave.trim().length >= 4 && (modoSedes === "todas" || sedeIds.length > 0);

  return (
    <div className="space-y-3">
      <Field label="Nombre completo">
        <input value={nombre} onChange={(e) => setNombre(e.target.value)} placeholder="Ej. Patricia Mejía" className={inputCls} style={inputStyle} />
      </Field>

      <Field label="Rol" hint={ROLES[rol].desc}>
        <div className="grid grid-cols-2 gap-2">
          {ROL_IDS.map((r) => (
            <button key={r} onClick={() => cambiarRol(r)} className="text-[11px] font-semibold py-2 px-2 rounded-md border text-left leading-tight"
              style={{
                borderColor: rol === r ? ROLES[r].color : COLORS.line,
                background: rol === r ? `${ROLES[r].color}15` : "white",
                color: rol === r ? ROLES[r].color : COLORS.slate,
              }}>
              {ROLES[r].label}
            </button>
          ))}
        </div>
      </Field>

      <Field label="Clave de acceso">
        <div className="relative">
          <input type={showClave ? "text" : "password"} value={clave} onChange={(e) => setClave(e.target.value)}
            placeholder="Mínimo 4 caracteres" className={`${inputCls} pr-10`} style={inputStyle} />
          <button onClick={() => setShowClave(!showClave)} className="absolute right-3 top-1/2 -translate-y-1/2">
            {showClave ? <EyeOff size={15} color={COLORS.slate} /> : <Eye size={15} color={COLORS.slate} />}
          </button>
        </div>
      </Field>

      {modoSedes === "todas" ? (
        <div className="text-xs rounded-md p-2.5" style={{ background: COLORS.cream, color: COLORS.slate }}>
          Este rol tiene acceso a <span className="font-semibold" style={cChar}>todas las sedes</span>.
        </div>
      ) : (
        <Field label={modoSedes === "una" ? "Sede que representa" : "Sedes a cargo"}
          hint={modoSedes === "varias" ? "Un técnico puede tener varias sedes." : null}>
          <div className="space-y-1.5">
            {sedes.map((s) => {
              const on = sedeIds.includes(s.id);
              return (
                <button key={s.id} onClick={() => toggleSede(s.id)}
                  className="w-full flex items-center gap-2 border rounded-md px-2.5 py-2 text-left"
                  style={{ borderColor: on ? COLORS.orange : COLORS.line, background: on ? `${COLORS.orange}0D` : "white" }}>
                  <span className="w-4 h-4 rounded border flex items-center justify-center shrink-0"
                    style={{ borderColor: on ? COLORS.orange : COLORS.line, background: on ? COLORS.orange : "white" }}>
                    {on && <CheckCircle2 size={11} color="white" />}
                  </span>
                  <span className="text-xs font-medium" style={cChar}>{s.nombre}</span>
                </button>
              );
            })}
          </div>
        </Field>
      )}

      <button disabled={!valido}
        onClick={() => { onSave({ id: initial?.id || uid("usr"), nombre: nombre.trim(), rol, clave: clave.trim(), sedeIds: modoSedes === "todas" ? [] : sedeIds }); onClose(); }}
        className="w-full py-2.5 rounded-md font-semibold text-sm text-white disabled:opacity-40" style={{ background: COLORS.orange }}>
        {initial ? "Guardar cambios" : "Crear usuario"}
      </button>
    </div>
  );
}

function AdminUsuarios({ data, persist }) {
  const [modal, setModal] = useState(null);

  const guardar = (u) => {
    const existe = data.usuarios.some((x) => x.id === u.id);
    persist((data) => ({ ...data, usuarios: existe ? data.usuarios.map((x) => (x.id === u.id ? u : x)) : [...data.usuarios, u] }));
  };

  return (
    <div className="mt-4">
      <div className="flex justify-end mb-3">
        <button onClick={() => setModal({})} className="flex items-center gap-1.5 text-xs font-semibold px-3 py-2 rounded-md text-white" style={{ background: COLORS.orange }}>
          <Plus size={13} /> Nuevo usuario
        </button>
      </div>

      {ROL_IDS.map((rolId) => {
        const usuarios = data.usuarios.filter((u) => u.rol === rolId);
        if (usuarios.length === 0) return null;
        return (
          <div key={rolId} className="mb-5">
            <SectionTitle count={usuarios.length}>{ROLES[rolId].label}</SectionTitle>
            <div className="space-y-2">
              {usuarios.map((u) => <FilaUsuario key={u.id} user={u} data={data} onEdit={() => setModal({ user: u })}
                onDelete={() => persist((data) => ({ ...data, usuarios: data.usuarios.filter((x) => x.id !== u.id) }))} />)}
            </div>
          </div>
        );
      })}

      {modal && (
        <Modal title={modal.user ? "Editar usuario" : "Nuevo usuario"} onClose={() => setModal(null)}>
          <FormUsuario initial={modal.user} sedes={data.sedes} onSave={guardar} onClose={() => setModal(null)} />
        </Modal>
      )}
    </div>
  );
}

function FilaUsuario({ user, data, onEdit, onDelete }) {
  const [ver, setVer] = useState(false);
  const rol = rolDe(user);
  const sedesTxt = rol.sedes === "todas" ? "Todas las sedes" : user.sedeIds.map((id) => sedeNombre(data.sedes, id)).join(", ") || "Sin sede";

  return (
    <div className="border rounded-md p-3" style={{ borderColor: COLORS.line, borderLeft: `3px solid ${rol.color}`, background: "white" }}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold" style={cChar}>{user.nombre}</p>
          <p className="text-[11px] mt-0.5 truncate" style={cSlate}>{sedesTxt}</p>
          <div className="flex items-center gap-1.5 mt-1.5">
            <KeyRound size={11} color={COLORS.slate} />
            <span className="text-xs font-mono" style={cSlate}>{ver ? user.clave : "••••••"}</span>
            <button onClick={() => setVer(!ver)}>{ver ? <EyeOff size={12} color={COLORS.slate} /> : <Eye size={12} color={COLORS.slate} />}</button>
          </div>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button onClick={onEdit}><Pencil size={13} color={COLORS.slate} /></button>
          <DeleteBtn onConfirm={onDelete} />
        </div>
      </div>
    </div>
  );
}


/* ============================================================================
   16.5. MONITOREO DE CONDICIÓN — todo a la vista, agrupado por sede.
   Cada sede muestra sus variables (texto completo) por ubicación y plan, con
   los meses en columnas; un mes se puede desplegar por día. El PDF usa la
   misma agrupación.
   ========================================================================= */

/* Lecturas por ubicación (sede|fase|activo) de los planes con monitoreo. */
function gruposMonitoreo(data) {
  const planes = new Map((data.planes || []).filter((p) => p.monitoreo).map((p) => [p.id, p]));
  const mapa = {};
  (data.ordenes || []).forEach((o) => {
    if (!o.planId || !planes.has(o.planId) || !o.sedeId) return;
    const checklist = o.checklist || [];
    if (!checklist.length) return;
    const key = `${o.sedeId}|${o.faseId || ""}|${o.activoId || ""}`;
    const fecha = o.fechaCompletada || o.fechaProgramada || "";
    const g = mapa[key] || (mapa[key] = {
      key, sedeId: o.sedeId, faseId: o.faseId || "", activoId: o.activoId || "", variables: {},
    });
    checklist.forEach((it) => {
      if (it.tipo === "texto") return;
      /* La variable se identifica por plan + nombre: dos planes distintos
         pueden tener un paso con el mismo texto (ej. "Horas de uso") y no
         deben mezclarse en la misma serie. */
      const clave = `${o.planId}|${it.texto}`;
      const v = g.variables[clave] || (g.variables[clave] = {
        clave, tipo: it.tipo, unidad: it.unidad, texto: it.texto,
        plan: planes.get(o.planId)?.tarea || "Sin plan", lecturas: [],
      });
      v.lecturas.push({ fecha, valor: it.tipo === "numero" ? Number(it.valor) || 0 : it.valor });
    });
  });
  /* En numéricas se calcula la diferencia contra la lectura anterior de la
     misma variable — útil para contadores acumulados (ej. horas de un
     generador: 80 - 50 = 30 horas de uso). */
  Object.values(mapa).forEach((g) => Object.values(g.variables).forEach((v) => {
    v.lecturas.sort((x, y) => (x.fecha || "").localeCompare(y.fecha || ""));
    v.lecturas = v.lecturas.map((l, i) => ({
      ...l, diferencia: v.tipo === "numero" && i > 0 ? l.valor - v.lecturas[i - 1].valor : null,
    }));
  }));
  return mapa;
}

/* Bloques por sede: cada uno con sus ubicaciones, variables por plan y las
   fechas con lecturas. */
function bloquesMonitoreo(data, grupos) {
  return (data.sedes || []).map((sede) => {
    const gs = Object.values(grupos).filter((g) => g.sedeId === sede.id);
    if (!gs.length) return null;
    const ubicaciones = gs.map((g) => {
      const fase = (sede.fases || []).find((f) => f.id === g.faseId);
      const activo = (fase?.activos || []).find((x) => x.id === g.activoId);
      const label = !g.faseId ? "Sede completa" : [fase?.nombre, activo?.nombre].filter(Boolean).join(" · ") || "Ubicación";
      const porPlan = {};
      Object.values(g.variables).forEach((v) => { (porPlan[v.plan] = porPlan[v.plan] || []).push(v); });
      Object.values(porPlan).forEach((vs) => vs.sort((x, y) => x.texto.localeCompare(y.texto, "es")));
      return { key: g.key, label, orden: `${g.faseId ? 1 : 0}${label}`, porPlan };
    }).sort((x, y) => x.orden.localeCompare(y.orden, "es"));
    const fechas = [...new Set(gs.flatMap((g) => Object.values(g.variables).flatMap((v) => v.lecturas.map((l) => l.fecha))).filter(Boolean))].sort();
    const nVariables = gs.reduce((n, g) => n + Object.keys(g.variables).length, 0);
    return { sede, ubicaciones, fechas, nVariables };
  }).filter(Boolean);
}

// Columnas: un mes plegado ocupa una columna; desplegado, una por fecha
function columnasMonitoreo(fechas, mesesAbiertos) {
  const cols = [];
  [...new Set(fechas.map(mesKey))].sort().forEach((m) => {
    const delMes = fechas.filter((f) => mesKey(f) === m);
    if (mesesAbiertos.has(m)) delMes.forEach((f) => cols.push({ key: f, mes: m, fecha: f, label: `${f.slice(8)}/${f.slice(5, 7)}`, plegado: false }));
    else cols.push({ key: m, mes: m, label: `${MESES[Number(m.slice(5)) - 1].slice(0, 3)} ${m.slice(2, 4)}`, plegado: true });
  });
  return cols;
}

/* Valor de una celda. En un mes plegado se muestra la última lectura del
   mes; en numéricas, la diferencia contra el cierre del mes anterior —
   que es el consumo real del período (ej. horas de uso del mes). */
function celdaMonitoreo(v, col) {
  if (!col.plegado) {
    const l = v.lecturas.filter((x) => x.fecha === col.fecha).pop();
    return l ? { valor: l.valor, delta: l.diferencia } : null;
  }
  const delMes = v.lecturas.filter((l) => mesKey(l.fecha) === col.mes);
  if (!delMes.length) return null;
  const ultima = delMes[delMes.length - 1];
  if (v.tipo !== "numero") return { valor: ultima.valor, delta: null };
  const previas = v.lecturas.filter((l) => mesKey(l.fecha) < col.mes);
  const base = previas.length ? previas[previas.length - 1].valor : null;
  return { valor: ultima.valor, delta: base === null ? null : ultima.valor - base };
}

function etiquetaMonitoreo(tipo, valor) {
  if (tipo === "estado") return { txt: valor === "bueno" ? "Bueno" : valor === "alarma" ? "Alarma" : valor === "malo" ? "Malo" : "—", color: ESTADO_PASO[valor]?.color || COLORS.slate };
  if (tipo === "validacion") return { txt: valor === "si" ? "Sí" : valor === "no" ? "No" : "—", color: VALIDACION[valor]?.color || COLORS.slate };
  if (tipo === "check") return { txt: valor ? "✓" : "–", color: valor ? COLORS.verde : COLORS.slate };
  return { txt: String(valor ?? "—"), color: COLORS.charcoal };
}

/* "Etiqueta: descripción" → la etiqueta en negrita y el resto normal, pero
   siempre el texto completo. */
const partesVariable = (texto) => {
  const t = String(texto || "");
  const i = t.indexOf(":");
  return i > 2 && i <= 40 ? [t.slice(0, i + 1), t.slice(i + 1).trim()] : ["", t];
};

function VistaMonitoreo({ data }) {
  const grupos = useMemo(() => gruposMonitoreo(data), [data.planes, data.ordenes]); // eslint-disable-line react-hooks/exhaustive-deps
  const bloques = useMemo(() => bloquesMonitoreo(data, grupos), [data.sedes, grupos]); // eslint-disable-line react-hooks/exhaustive-deps
  const [fSede, setFSede] = useState("todas");
  const [mesesAbiertos, setMesesAbiertos] = useState(() => new Set());
  const [cerradas, setCerradas] = useState(() => new Set());
  const [generando, setGenerando] = useState(false);
  const [progreso, setProgreso] = useState("");
  const [avisoPDF, setAvisoPDF] = useState("");

  const visibles = bloques.filter((b) => fSede === "todas" || b.sede.id === fSede);
  const meses = [...new Set(visibles.flatMap((b) => b.fechas.map(mesKey)))].sort();
  const toggle = (setter) => (k) => setter((s) => { const n = new Set(s); n.has(k) ? n.delete(k) : n.add(k); return n; });
  const toggleMes = toggle(setMesesAbiertos);
  const toggleSede = toggle(setCerradas);

  const hacerPDF = async () => {
    setGenerando(true); setAvisoPDF(""); setProgreso("Preparando…");
    try {
      const titulo = fSede === "todas" ? "Todas las sedes" : visibles[0]?.sede.nombre || "";
      const blob = await generarPDF(construirReporteMonitoreoHTML(titulo, visibles, mesesAbiertos), { onProgreso: setProgreso });
      const slug = sinTildes(titulo).replace(/[^a-z0-9]+/g, "-").replace(/(^-|-$)/g, "");
      const nombre = `monitoreo-${slug || "reporte"}-${fmtDate(new Date())}.pdf`;
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url; a.download = nombre;
      document.body.appendChild(a); a.click(); document.body.removeChild(a);
      URL.revokeObjectURL(url);
      setAvisoPDF(`Descargado ${nombre}`);
    } catch (e) {
      console.error("[pdf monitoreo]", e);
      setAvisoPDF("No se pudo generar el PDF.");
    } finally {
      setGenerando(false); setProgreso("");
      setTimeout(() => setAvisoPDF(""), 6000);
    }
  };

  if (!bloques.length) {
    return (
      <div className="mt-4">
        <Empty>
          Aún no hay lecturas. Marca un plan como "monitoreo de condición" y completa al menos una orden con checklist para ver datos aquí.
        </Empty>
      </div>
    );
  }

  return (
    <div className="mt-4 space-y-3">
      <p className="text-xs" style={cSlate}>
        Variables de los planes con monitoreo de condición, agrupadas por sede. Cada columna es un mes con su última
        lectura; toca un mes para verlo por día. Para agregar más, marca un plan como "monitoreo de condición" en Configuración.
      </p>

      <div className="flex items-center gap-2 flex-wrap">
        {bloques.length > 1 && (
          <select value={fSede} onChange={(e) => setFSede(e.target.value)}
            className="border rounded-md px-2 py-2 text-sm bg-white flex-1 min-w-0" style={inputStyle}>
            <option value="todas">Todas las sedes ({bloques.length})</option>
            {bloques.map((b) => <option key={b.sede.id} value={b.sede.id}>{b.sede.nombre}</option>)}
          </select>
        )}
        <button onClick={hacerPDF} disabled={generando}
          className="flex items-center gap-1.5 text-xs font-semibold px-3 py-2 rounded-md text-white disabled:opacity-60 shrink-0"
          style={{ background: COLORS.charcoal }}>
          <Download size={13} /> {generando ? (progreso || "Generando…") : "PDF"}
        </button>
      </div>

      <div className="flex items-center gap-1.5 flex-wrap">
        <span className="text-[10px]" style={cSlate}>Ver por día:</span>
        {meses.map((m) => (
          <button key={m} onClick={() => toggleMes(m)} className="text-[10px] font-semibold px-2 py-1 rounded"
            style={mesesAbiertos.has(m) ? { background: COLORS.orange, color: "white" } : { border: `1px solid ${COLORS.line}`, color: COLORS.slate }}>
            {MESES[Number(m.slice(5)) - 1].slice(0, 3)} {m.slice(2, 4)}
          </button>
        ))}
        {bloques.length > 1 && (
          <span className="ml-auto flex gap-2">
            <button onClick={() => setCerradas(new Set())} className="text-[10px] font-semibold" style={cOrange}>Desplegar todo</button>
            <button onClick={() => setCerradas(new Set(visibles.map((b) => b.sede.id)))} className="text-[10px] font-semibold" style={cSlate}>Plegar todo</button>
          </span>
        )}
      </div>
      {avisoPDF && <p className="text-[11px]" style={cSlate}>{avisoPDF}</p>}

      {visibles.map((b) => (
        <SedeMonitoreo key={b.sede.id} bloque={b} mesesAbiertos={mesesAbiertos} onToggleMes={toggleMes}
          abierta={!cerradas.has(b.sede.id)} onToggle={() => toggleSede(b.sede.id)} />
      ))}

      <p className="text-[10px]" style={cSlate}>
        En variables numéricas, el número pequeño es la diferencia con la lectura anterior; en un mes agrupado, el
        consumo de ese mes.
      </p>
    </div>
  );
}

function SedeMonitoreo({ bloque, mesesAbiertos, onToggleMes, abierta, onToggle }) {
  const { sede, ubicaciones, fechas, nVariables } = bloque;
  const columnas = columnasMonitoreo(fechas, mesesAbiertos);
  const ultima = fechas[fechas.length - 1];
  const bd = `1px solid ${COLORS.line}`;
  const nCols = columnas.length + 1;
  const variableW = "clamp(160px, 34vw, 360px)";

  return (
    <div className="border rounded-md overflow-hidden text-left" style={{ ...cardStyle, borderLeft: `3px solid ${COLORS.orange}` }}>
      <button onClick={onToggle} className="w-full flex items-center gap-2 px-3 py-2.5 text-left" style={{ background: COLORS.paper }}>
        {abierta ? <ChevronDown size={15} color={COLORS.charcoal} /> : <ChevronRight size={15} color={COLORS.charcoal} />}
        <Building2 size={14} color={COLORS.orange} className="shrink-0" />
        <span className="text-sm font-bold flex-1 min-w-0" style={cChar}>{sede.nombre}</span>
        <span className="text-[10px] shrink-0 text-right" style={cSlate}>
          {nVariables} variable(s){ultima ? ` · última lectura ${ultima.split("-").reverse().join("/")}` : ""}
        </span>
      </button>

      {abierta && (
        <div style={{ overflowX: "auto", borderTop: bd }}>
          <table style={{ borderCollapse: "separate", borderSpacing: 0, width: "max-content", minWidth: "100%" }}>
            <thead>
              <tr>
                <th className="sticky left-0 z-20 bg-white text-left px-2 py-1.5"
                  style={{ borderBottom: bd, borderRight: bd, width: variableW, minWidth: variableW, maxWidth: variableW, fontSize: 10, ...cChar }}>
                  Variable
                </th>
                {columnas.map((c) => (
                  <th key={c.key} onClick={() => onToggleMes(c.mes)} title={c.plegado ? "Ver por día" : "Agrupar el mes"}
                    className="bg-white px-1.5 py-1.5 cursor-pointer"
                    style={{ borderBottom: bd, borderRight: bd, minWidth: c.plegado ? 56 : 44, fontSize: 10 }}>
                    <span style={{ color: c.plegado ? COLORS.orange : COLORS.slate, fontWeight: 700, whiteSpace: "nowrap" }}>{c.label}</span>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {ubicaciones.map((u) => (
                <React.Fragment key={u.key}>
                  {ubicaciones.length > 1 && (
                    <tr>
                      <td colSpan={nCols} className="px-2 py-1.5" style={{ background: COLORS.charcoal, color: "white", fontSize: 10, fontWeight: 700 }}>
                        <span className="sticky left-2">{u.label}</span>
                      </td>
                    </tr>
                  )}
                  {Object.entries(u.porPlan).map(([plan, vars]) => (
                    <React.Fragment key={plan}>
                      <tr>
                        <td colSpan={nCols} className="px-2 py-1.5"
                          style={{ background: COLORS.cream, borderBottom: bd, fontSize: 11, fontWeight: 700, ...cChar }}>
                          <span className="sticky left-2">{plan} <span style={{ fontWeight: 400, color: COLORS.slate }}>· {vars.length} variable(s)</span></span>
                        </td>
                      </tr>
                      {vars.map((v) => {
                        const [etq, resto] = partesVariable(v.texto);
                        return (
                          <tr key={v.clave}>
                            <td className="sticky left-0 z-10 bg-white px-2 py-1.5 align-top"
                              style={{ borderBottom: bd, borderRight: bd, width: variableW, minWidth: variableW, maxWidth: variableW, fontSize: 11, lineHeight: 1.3, whiteSpace: "normal", wordBreak: "break-word" }}>
                              {etq && <b style={cChar}>{etq} </b>}<span style={etq ? cSlate : cChar}>{resto}</span>
                              {v.unidad ? <span style={cSlate}> ({v.unidad})</span> : null}
                            </td>
                            {columnas.map((c) => {
                              const d = celdaMonitoreo(v, c);
                              if (!d) return <td key={c.key} className="text-center align-middle" style={{ borderBottom: bd, borderRight: bd, fontSize: 10, color: COLORS.line }}>·</td>;
                              if (v.tipo === "numero") {
                                return (
                                  <td key={c.key} className="text-center align-middle px-1 py-1" style={{ borderBottom: bd, borderRight: bd }}>
                                    <div style={{ fontSize: 11, fontWeight: 700, color: COLORS.charcoal, lineHeight: 1.15 }}>{d.valor}</div>
                                    {d.delta !== null && (
                                      <div style={{ fontSize: 9, lineHeight: 1.1, color: d.delta >= 0 ? COLORS.verde : COLORS.rojo }}>
                                        {d.delta >= 0 ? "+" : ""}{d.delta}
                                      </div>
                                    )}
                                  </td>
                                );
                              }
                              const et = etiquetaMonitoreo(v.tipo, d.valor);
                              return (
                                <td key={c.key} className="text-center align-middle px-1 py-1"
                                  style={{ borderBottom: bd, borderRight: bd, fontSize: 11, fontWeight: 700, color: et.color }}>
                                  {et.txt}
                                </td>
                              );
                            })}
                          </tr>
                        );
                      })}
                    </React.Fragment>
                  ))}
                </React.Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/* ============================================================================
   17. VISTA ADMIN (control total)  y  VISTA SUPERVISOR CLIENTE (solo aprueba)
   ========================================================================= */

function VistaAdmin({ data, persist, persistYa, user, onLogout, ultimaSync }) {
  const [tab, setTab] = useState(SOL_DE_AVISO ? "actividades" : "dashboard");
  const [mes, setMes] = useState(mesKey(fmtDate(new Date())));
  // Al tocar una notificación de solicitud nueva, se salta a Programación
  const destinoNotif = React.useContext(NotifCtx)?.destino;
  const [destinoAplicado, setDestinoAplicado] = useState(null);
  const [focoProg, setFocoProg] = useState(null);   // solicitud a abrir al llegar a Programación
  if (destinoNotif && destinoNotif.ts !== destinoAplicado) {
    setDestinoAplicado(destinoNotif.ts);
    setTab(destinoNotif.tab);
    setFocoProg(destinoNotif);
  }
  const cambiarTab = (t) => { setTab(t); setFocoProg(null); };

  const tabs = [
    { id: "dashboard", label: "Dashboard", icon: <BarChart3 size={14} /> },
    { id: "sedes", label: "Sedes", icon: <Building2 size={14} /> },
    { id: "programacion", label: "Programación", icon: <CalendarDays size={14} /> },
    { id: "actividades", label: "Actividades", icon: <ClipboardList size={14} /> },
    { id: "planual", label: "Plan anual", icon: <CalendarDays size={14} /> },
    { id: "monitoreo", label: "Monitoreo", icon: <BarChart3 size={14} /> },
    { id: "bodega", label: "Bodega", icon: <Layers size={14} /> },
    { id: "servicios", label: "Servicios", icon: <Wrench size={14} /> },
    { id: "presupuesto", label: "Presupuesto", icon: <Wallet size={14} /> },
    { id: "config", label: "Configuración", icon: <Users size={14} /> },
  ];

  const [planModal, setPlanModal] = useState(null);

  return (
   <ProveedorDetalle data={data}>
    <div className="w-full max-w-screen-2xl mx-auto px-4 lg:px-8 pb-16">
      <AppHeader user={user} onLogout={onLogout} ultimaSync={ultimaSync} sedesTexto="Todas las sedes" />
      <Tabs tabs={tabs} active={tab} onChange={cambiarTab} />

      {tab === "dashboard" && <Dashboard data={data} persist={persist} sedes={data.sedes} mes={mes} onMesChange={setMes} mostrarPresupuesto mostrarCosto mostrarSatisfaccion />}
      {tab === "presupuesto" && <VistaPresupuesto data={data} mes={mes} onMesChange={setMes} />}
      {tab === "sedes" && <AdminSedes data={data} persist={persist} />}
      {tab === "programacion" && <AdminProgramacion data={data} persist={persist} persistYa={persistYa} user={user} foco={focoProg} />}
      {tab === "actividades" && <VistaActividades data={data} persist={persist} persistYa={persistYa} user={user} rol="admin" />}
      {tab === "planual" && <VistaPlanAnual data={data} sedes={data.sedes} />}
      {tab === "monitoreo" && <VistaMonitoreo data={data} />}
      {tab === "bodega" && <VistaBodega key={focoProg?.ts || 0} data={data} persist={persist} sedes={data.sedes} editable user={user} foco={focoProg} />}
      {tab === "servicios" && <VistaServicios data={data} persist={persist} user={user} />}
      {tab === "config" && <AdminConfiguracion data={data} persist={persist} setPlanModal={setPlanModal} />}

      {planModal && (
        <Modal title={planModal.plan ? "Editar plan" : "Nuevo plan"} onClose={() => setPlanModal(null)} wide>
          <FormPlan data={data} initial={planModal.plan}
            onAddCategoria={(c) => persist((data) => ({ ...data, categorias: [...(data.categorias || CATEGORIAS_BASE), c] }))}
            onSave={(plan) => {
              const existe = data.planes.some((p) => p.id === plan.id);
              persist((data) => ({ ...data, planes: existe ? data.planes.map((p) => (p.id === plan.id ? plan : p)) : [...data.planes, plan] }));
            }}
            onClose={() => setPlanModal(null)} />
        </Modal>
      )}
    </div>
   </ProveedorDetalle>
  );
}

/* ============================================================================
   18. APP  (una puerta de entrada, el rol decide la vista)
   ========================================================================= */

/* ============================================================================
   NOTIFICACIONES (campana del encabezado)
   Supervisor y técnico: solicitudes nuevas (el técnico, solo de sus sedes).
   Solicitante: sus solicitudes finalizadas (incluidas las pasadas a servicio).
   Lo leído se recuerda por usuario en este dispositivo (lista de ids), así
   una solicitud que llega tarde por la sincronización no se pierde. La
   primera vez solo quedan sin leer las de los últimos 7 días.
   ========================================================================= */
const NOTIF_DIAS_PRIMERA_VEZ = 7;
const NOTIF_DIAS_VENTANA = 45;   // más atrás no se notifica ni se guarda

const NotifCtx = React.createContext(null);
const notifClave = (user) => `notif_vistas_${user.id}`;
const haceDias = (n) => { const d = new Date(); d.setDate(d.getDate() - n); return fmtDate(d); };

function notifLeer(user) {
  try {
    const v = JSON.parse(localStorage.getItem(notifClave(user)) || "null");
    return Array.isArray(v) ? new Set(v) : null;
  } catch { return null; }
}
function notifGuardar(user, ids) {
  try { localStorage.setItem(notifClave(user), JSON.stringify([...ids])); } catch { /* sin almacenamiento */ }
}

/* Notificaciones posibles del usuario dentro de la ventana, más recientes primero. */
function notificacionesDe(data, user) {
  const ventana = haceDias(NOTIF_DIAS_VENTANA);
  let lista = [];
  if (user.rol === "solicitante") {
    lista = [
      ...(data.solicitudes || []).filter((s) => s.solicitanteId === user.id),
      ...(data.servicios || []).filter((x) => x.desdeSolicitud && x.solicitanteId === user.id).map((x) => ({ ...x, esServicio: true })),
    ]
      .filter((s) => s.estado === "completada" && s.fechaCompletada && s.fechaCompletada >= ventana)
      .map((s) => ({
        id: s.id, codigo: s.codigo, sedeId: s.sedeId, esServicio: !!s.esServicio,
        texto: s.descripcion || tituloServicio(s), fecha: s.fechaCompletada, hora: s.horaCompletada || "",
        nota: resolucionDe(s),
      }));
  } else if (user.rol === "admin" || user.rol === "tecnico") {
    const sedes = user.rol === "tecnico" ? (user.sedeIds || []) : null;
    lista = [
      ...(data.solicitudes || []).map((s) => ({ ...s, f: s.fecha, h: s.hora })),
      // Las que ya pasaron a servicio también fueron solicitudes nuevas
      ...(data.servicios || []).filter((x) => x.desdeSolicitud)
        .map((x) => ({ ...x, esServicio: true, f: x.fechaReporte || x.createdAt, h: x.horaReporte })),
    ]
      .filter((s) => (!sedes || sedes.includes(s.sedeId)) && s.solicitanteId !== user.id && s.f && s.f >= ventana)
      .map((s) => ({
        id: s.id, codigo: s.codigo, sedeId: s.sedeId, criticidad: s.criticidad, esServicio: !!s.esServicio,
        texto: s.descripcion || "", fecha: s.f, hora: s.h || "",
      }));
  }
  /* Material: al supervisor le llega cada pedido nuevo (lo lleva a
     Pendientes de compra); al técnico, cuando su material se compró o se
     entregó (lo lleva a la orden). */
  if (user.rol === "admin" || user.rol === "tecnico") {
    const sedes = user.rol === "tecnico" ? (user.sedeIds || []) : null;
    necesidadesDe(data, sedes).forEach(({ n, orden, tipo }) => {
      const base = { codigo: orden.codigo, sedeId: orden.sedeId, material: true };
      if (user.rol === "admin" && n.estado === "pendiente" && n.usuarioId !== user.id && n.fecha >= ventana) {
        lista.push({ ...base, id: `matreq|${n.id}`, texto: `Material pedido: ${textoNecesidad(n)}`,
          fecha: n.fecha, hora: n.hora || "", tab: "bodega", compras: true });
      }
      if (user.rol === "tecnico" && orden.tecnicoId === user.id && ["comprado", "entregado"].includes(n.estado)
        && n.fechaEstado && n.fechaEstado >= ventana) {
        lista.push({ ...base, id: `mat|${n.id}|${n.estado}`, texto: `Material ${ESTADOS_NECESIDAD[n.estado].label.toLowerCase()}: ${textoNecesidad(n)}`,
          fecha: n.fechaEstado, hora: n.horaEstado || "", tab: "mias", orden: { tipo, id: orden.id } });
      }
    });
  }
  /* Servicio rechazado: avisa al técnico de la orden que lo esperaba. */
  if (user.rol === "tecnico") {
    (data.servicios || []).filter((s) => s.estado === "rechazada" && s.origenId).forEach((s) => {
      const orden = (data.solicitudes || []).find((x) => x.id === s.origenId);
      const [f, h] = String(s.decididoEn || "").split(" · ");
      if (!orden || orden.tecnicoId !== user.id || !f || f < ventana) return;
      lista.push({ id: `srvrech|${s.id}`, codigo: orden.codigo, sedeId: orden.sedeId, material: true, etiqueta: "Servicio rechazado",
        texto: `Servicio ${s.codigo} rechazado${s.motivoRechazo ? `: ${s.motivoRechazo}` : ""}. La orden volvió a En proceso.`,
        fecha: f, hora: h || "", tab: "mias", orden: { tipo: "correctivo", id: orden.id } });
    });
  }
  return lista.sort((a, b) => `${b.fecha} ${b.hora}`.localeCompare(`${a.fecha} ${a.hora}`));
}

/* Leídas al entrar por primera vez en este dispositivo: todo lo anterior a 7 días. */
function notifVistasIniciales(data, user) {
  const guardadas = notifLeer(user);
  if (guardadas) return guardadas;
  const corte = haceDias(NOTIF_DIAS_PRIMERA_VEZ);
  const iniciales = new Set(notificacionesDe(data, user).filter((n) => n.fecha < corte).map((n) => n.id));
  notifGuardar(user, iniciales);
  return iniciales;
}

/* Qué abrir en Programación para una solicitud notificada: la activación si
   sigue sin programar, o su ficha de ejecución si ya tiene fecha. Las que
   pasaron a servicio solo llevan a la pestaña. */
function focoProgramacion(data, id) {
  const sol = (data.solicitudes || []).find((s) => s.id === id);
  if (!sol) return null;
  if (sol.estado === "pendiente") {
    const pend = getPendientes(data).find((p) => p.key === `sol|${id}`);
    return pend ? { activar: pend } : null;
  }
  return { ejecutar: { tipo: "correctivo", id } };
}

/* Campana con el número de notificaciones sin leer; abre el panel. */
function BotonNotificaciones() {
  const notif = React.useContext(NotifCtx);
  if (!notif) return null;
  return (
    <button onClick={notif.abrir} title="Notificaciones"
      className="relative w-8 h-8 rounded-md border flex items-center justify-center shrink-0" style={bLine}>
      <Bell size={14} color={COLORS.charcoal} />
      {notif.sinLeer > 0 && (
        <span className="absolute -top-1.5 -right-1.5 min-w-4 h-4 px-1 rounded-full text-[9px] font-bold text-white flex items-center justify-center"
          style={{ background: COLORS.rojo }}>
          {notif.sinLeer > 99 ? "99+" : notif.sinLeer}
        </span>
      )}
    </button>
  );
}

function ProveedorNotificaciones({ data, persist, user, children }) {
  const habilitado = ["admin", "tecnico", "solicitante"].includes(user.rol);
  const [vistas, setVistas] = useState(() => (habilitado ? notifVistasIniciales(data, user) : new Set()));
  const [abierto, setAbierto] = useState(false);
  const [detalle, setDetalle] = useState(null);
  const [destino, setDestino] = useState(null);   // pestaña a la que debe saltar la vista
  const todas = useMemo(() => (habilitado ? notificacionesDe(data, user) : []), [data, user, habilitado]);
  const sinLeer = todas.filter((n) => !vistas.has(n.id));
  const leidas = todas.filter((n) => vistas.has(n.id)).slice(0, 10);
  const esSolicitante = user.rol === "solicitante";
  const verCostos = user.rol === "admin";

  const marcar = (ids) => {
    // Solo se conservan los ids que siguen en la ventana, para que la lista no crezca
    const enVentana = new Set(todas.map((n) => n.id));
    const nuevas = new Set([...vistas, ...ids].filter((id) => enVentana.has(id)));
    notifGuardar(user, nuevas);
    setVistas(nuevas);
  };
  /* Solicitante: ve el detalle (y califica si está completada).
     Supervisor y técnico: van directo a Programación. */
  const abrirDetalle = (n) => {
    marcar([n.id]);
    if (esSolicitante) { setDetalle(n); return; }
    setAbierto(false);
    setDestino((d) => ({ tab: n.tab || "programacion", ts: (d?.ts || 0) + 1, id: n.id, orden: n.orden, compras: n.compras }));
  };
  const calificar = (id, patch) =>
    persist((data) => ({ ...data, solicitudes: data.solicitudes.map((x) => (x.id === id ? { ...x, ...patch } : x)) }));

  // Lo que se abre al tocar una notificación: la solicitud o el servicio en que se convirtió
  const solicitud = detalle && (data.solicitudes || []).find((s) => s.id === detalle.id);
  const servicio = detalle && !solicitud && (data.servicios || []).find((s) => s.id === detalle.id);

  /* Estado actual de la orden de cada aviso, para verlo sin abrirla */
  const ordenDe = (x) => {
    if (x.orden) {
      const col = x.orden.tipo === "preventivo" ? "ordenes" : x.orden.tipo === "servicio" ? "servicios" : "solicitudes";
      return (data[col] || []).find((o) => o.id === x.orden.id);
    }
    return (data.solicitudes || []).find((o) => o.id === x.id) || (data.servicios || []).find((o) => o.id === x.id);
  };
  const fila = (x, leida) => (
    <button key={x.id} onClick={() => abrirDetalle(x)}
      className="w-full text-left border rounded-md p-2.5 hover:shadow-sm transition-shadow"
      style={{ ...cardStyle, opacity: leida ? 0.65 : 1, borderLeft: `3px solid ${esSolicitante ? COLORS.verde : x.material ? COLORS.orange : (CRITICIDAD[x.criticidad]?.color || COLORS.slate)}` }}>
      <div className="flex items-center justify-between gap-2 flex-wrap">
        <div className="flex items-center gap-1.5 flex-wrap">
          {!leida && <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ background: COLORS.rojo }} />}
          <span className="text-[11px] font-bold" style={cOrange}>{x.codigo}</span>
          {x.esServicio && <TipoChip tipo="servicio" />}
          {x.material && <Chip color={COLORS.orange}>{x.etiqueta || "Material"}</Chip>}
          {!esSolicitante && x.criticidad && CRITICIDAD[x.criticidad] && (
            <Chip color={CRITICIDAD[x.criticidad].color}>{CRITICIDAD[x.criticidad].label}</Chip>
          )}
          <span className="text-[11px] font-semibold" style={cChar}>{sedeNombre(data.sedes, x.sedeId)}</span>
        </div>
        <span className="flex items-center gap-1.5">
          {!esSolicitante && ordenDe(x) && <EstadoChip estado={ordenDe(x).estado} motivo={ordenDe(x).motivoEspera} />}
          <span className="text-[10px]" style={cSlate}>
            {esSolicitante ? "Finalizada el " : ""}{x.fecha}{x.hora ? ` · ${x.hora}` : ""}
          </span>
        </span>
      </div>
      <p className="text-xs mt-1" style={cChar}>{x.texto.length > 140 ? `${x.texto.slice(0, 138)}…` : x.texto}</p>
      {esSolicitante && x.nota && (
        <p className="text-[11px] mt-1" style={cSlate}><b>Resuelto:</b> {x.nota.length > 120 ? `${x.nota.slice(0, 118)}…` : x.nota}</p>
      )}
    </button>
  );

  return (
    <NotifCtx.Provider value={habilitado ? { sinLeer: sinLeer.length, abrir: () => setAbierto(true), destino } : null}>
      {children}

      {abierto && !detalle && (
        <Modal title={esSolicitante ? "Solicitudes finalizadas" : "Notificaciones"} onClose={() => setAbierto(false)} wide>
          <div className="flex items-center justify-between gap-2 mb-3">
            <p className="text-xs" style={cSlate}>
              {sinLeer.length === 0
                ? "No tienes notificaciones sin leer."
                : `${sinLeer.length} sin leer. ${esSolicitante ? "Toca una para ver el detalle y calificarla." : "Toca una para abrirla."}`}
            </p>
            {sinLeer.length > 0 && (
              <button onClick={() => marcar(sinLeer.map((n) => n.id))} className="text-[11px] font-semibold shrink-0" style={cOrange}>
                Marcar todas como leídas
              </button>
            )}
          </div>
          <div className="space-y-2">{sinLeer.map((x) => fila(x, false))}</div>
          {leidas.length > 0 && (
            <>
              <p className="text-[10px] font-semibold uppercase tracking-wide mt-4 mb-2" style={cSlate}>Anteriores</p>
              <div className="space-y-2">{leidas.map((x) => fila(x, true))}</div>
            </>
          )}
        </Modal>
      )}

      {detalle && (
        <Modal title={detalle.codigo} onClose={() => setDetalle(null)} wide>
          <div className="text-left">
            {solicitud ? (
              <>
                {esSolicitante && solicitud.estado === "completada" && (
                  <div className="mb-3">
                    <BloqueCalificacion solicitud={solicitud} onCalificar={(patch) => calificar(solicitud.id, patch)} />
                  </div>
                )}
                <DetalleActividad data={data} onClose={() => setDetalle(null)}
                  item={{ ...solicitud, tipo: "correctivo", tarea: solicitud.descripcion, ocultarCosto: !verCostos, sinCalificacion: esSolicitante }} />
              </>
            ) : servicio ? (
              <FichaServicio srv={servicio} data={data} costos={verCostos} />
            ) : (
              <Empty>Esta solicitud ya no está disponible.</Empty>
            )}
          </div>
          <button onClick={() => setDetalle(null)} className="w-full mt-3 text-xs font-semibold py-2 rounded-md border"
            style={{ borderColor: COLORS.line, color: COLORS.charcoal }}>
            Volver a las notificaciones
          </button>
        </Modal>
      )}
    </NotifCtx.Provider>
  );
}

/* Sesión recordada en el dispositivo: si el navegador cierra o recarga la
   app (pasa a menudo en el celular al cambiar de aplicación), se vuelve a
   entrar sin pedir la clave. Dura un día desde el último uso y se cierra
   sola si al usuario le cambian la clave o lo eliminan. Solo se guarda el id
   y una huella de la clave, no la clave. */
const SESION_CLAVE = "sesion_mantenimiento";
const SESION_DIAS = 1;
const huellaClave = (clave) => {
  let h = 0;
  for (const c of String(clave || "")) h = (h * 31 + c.charCodeAt(0)) | 0;
  return h.toString(36);
};
function guardarSesion(u) {
  try {
    localStorage.setItem(SESION_CLAVE, JSON.stringify({ id: u.id, huella: huellaClave(u.clave), exp: Date.now() + SESION_DIAS * 864e5 }));
  } catch { /* sin almacenamiento: la sesión dura lo que la pestaña */ }
}
function leerSesion() {
  try {
    const s = JSON.parse(localStorage.getItem(SESION_CLAVE) || "null");
    if (!s?.id || !(s.exp > Date.now())) return null;
    // Cada vez que se abre la app se renueva el plazo
    localStorage.setItem(SESION_CLAVE, JSON.stringify({ ...s, exp: Date.now() + SESION_DIAS * 864e5 }));
    return s;
  } catch { return null; }
}
function borrarSesion() {
  try { localStorage.removeItem(SESION_CLAVE); } catch { /* sin almacenamiento */ }
}

export default function App() {
  const { data, persist, persistYa, loading, ultimaSync, syncError } = useSystemData();
  const [sesion, setSesion] = useState(leerSesion);
  // El usuario se toma siempre de la base: si le cambian el rol o las sedes, se refleja al momento
  const user = (sesion && (data?.usuarios || []).find((u) => u.id === sesion.id && huellaClave(u.clave) === sesion.huella)) || null;
  const setUser = (u) => {
    if (u) { guardarSesion(u); setSesion({ id: u.id, huella: huellaClave(u.clave) }); }
    else { borrarSesion(); setSesion(null); }
  };

  const vista = () => {
    switch (user.rol) {
      case "solicitante": return <VistaSolicitante data={data} persist={persist} persistYa={persistYa} user={user} onLogout={() => setUser(null)} ultimaSync={ultimaSync} />;
      case "tecnico": return <VistaTecnico data={data} persist={persist} persistYa={persistYa} user={user} onLogout={() => setUser(null)} ultimaSync={ultimaSync} />;
      // El perfil Cliente se retiró: todo lo gestiona el supervisor
      case "cliente": return (
        <div className="min-h-screen flex items-center justify-center p-6">
          <div className="max-w-sm text-center space-y-3">
            <p className="text-sm font-semibold" style={cChar}>Este perfil ya no está disponible.</p>
            <p className="text-xs" style={cSlate}>La aprobación de servicios ahora la gestiona el supervisor. Si necesitas acceso, pídeselo al administrador.</p>
            <button onClick={() => setUser(null)} className="text-xs font-semibold px-3 py-2 rounded-md border" style={{ borderColor: COLORS.line, color: COLORS.charcoal }}>Salir</button>
          </div>
        </div>
      );
      default: return <VistaAdmin data={data} persist={persist} persistYa={persistYa} user={user} onLogout={() => setUser(null)} ultimaSync={ultimaSync} />;
    }
  };

  return (
    <div className="min-h-screen" style={{ background: COLORS.paper }}>
      <style>{`@import url('https://fonts.googleapis.com/css2?family=Barlow+Condensed:wght@600;700&family=Inter:wght@400;500;600;700&display=swap'); * { font-family: 'Inter', sans-serif; -webkit-tap-highlight-color: transparent; }`}</style>
      {syncError && (
        <div
          className="px-4 py-2 text-xs font-medium text-center"
          style={{ background: "#FDE8E4", color: COLORS.rojo }}
        >
          {syncError}
        </div>
      )}
      {loading || !data ? (
        <div className="flex items-center justify-center h-screen text-sm" style={cSlate}>Cargando sistema…</div>
      ) : !user ? (
        <Login usuarios={data.usuarios} onLogin={setUser} />
      ) : (
        <ProveedorNotificaciones key={user.id} data={data} persist={persist} user={user}>
          {vista()}
        </ProveedorNotificaciones>
      )}
    </div>
  );
}
