import { useCallback, useEffect, useState } from "react";
import { BellRing, BellOff, X } from "lucide-react";
import { pushBorrar, pushEstado, pushPrueba, pushRegistrar } from "./api/db.js";

/* Botón "Activar notificaciones" (técnicos y supervisores).
   - El permiso se pide SOLO al tocar el botón, nunca solo (iOS lo exige).
   - En iPhone solo hay push con la app instalada en la pantalla de inicio (iOS 16.4+): antes de ofrecer el botón se
     muestra la guía "Compartir > Agregar a pantalla de inicio".
   - Estados: sin soporte, iPhone sin instalar, permiso denegado, inactivas y activas (con prueba y desactivar).
   La llave pública VAPID viene de VITE_VAPID_PUBLIC_KEY; sin ella el botón no aparece. */
const VAPID = import.meta.env.VITE_VAPID_PUBLIC_KEY || "";
const NARANJA = "#ED5B23", CARBON = "#35383C", LINEA = "#E3E0D8", GRIS = "#787D85";

const aUint8 = (b64) => {
  const base = (b64 + "=".repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  const bin = atob(base);
  return Uint8Array.from([...bin].map((c) => c.charCodeAt(0)));
};
const esIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
const esStandalone = () => window.matchMedia?.("(display-mode: standalone)").matches || navigator.standalone === true;
const hayPush = () => "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;

// ¿La suscripción del dispositivo se creó con la llave VAPID actual? Si se cambiaron las llaves, la vieja ya no sirve.
const mismaLlave = (sub) => {
  const guardada = sub?.options?.applicationServerKey;
  if (!guardada) return true;   // el navegador no la expone: se da por buena
  const a = new Uint8Array(guardada), b = aUint8(VAPID);
  return a.length === b.length && a.every((v, i) => v === b[i]);
};

async function registro() {
  await navigator.serviceWorker.register("/sw.js");
  return navigator.serviceWorker.ready;
}

export default function ActivarPush({ user }) {
  const [estado, setEstado] = useState("cargando");   // cargando | sin-soporte | ios-instalar | denegado | inactivo | activo
  const [abierto, setAbierto] = useState(false);
  const [mensaje, setMensaje] = useState("");
  const [ocupado, setOcupado] = useState(false);

  const detectar = useCallback(async () => {
    if (esIOS() && !esStandalone()) return "ios-instalar";
    if (!hayPush()) return "sin-soporte";
    if (Notification.permission === "denied") return "denegado";
    try {
      const reg = await navigator.serviceWorker.getRegistration("/sw.js");
      const sub = reg && (await reg.pushManager.getSubscription());
      if (sub && Notification.permission === "granted" && mismaLlave(sub) && (await pushEstado(user.id, user.clave, sub.endpoint))) return "activo";
    } catch (e) { console.error("No se pudo comprobar la suscripción", e); }
    return "inactivo";
  }, [user.id, user.clave]);

  useEffect(() => {
    let vivo = true;
    const t = setTimeout(async () => { const e = await detectar(); if (vivo) setEstado(e); }, 0);
    return () => { vivo = false; clearTimeout(t); };
  }, [detectar]);

  // El aviso suelto (fuera de la ventana) se retira solo
  useEffect(() => {
    if (!mensaje) return undefined;
    const t = setTimeout(() => setMensaje(""), 4500);
    return () => clearTimeout(t);
  }, [mensaje]);

  if (!VAPID) return null;

  const activar = async () => {
    setOcupado(true); setMensaje("");
    try {
      const permiso = await Notification.requestPermission();   // dentro del toque del botón
      if (permiso !== "granted") { setEstado(permiso === "denied" ? "denegado" : "inactivo"); return; }
      const reg = await registro();
      let sub = await reg.pushManager.getSubscription();
      if (sub && !mismaLlave(sub)) { await sub.unsubscribe(); sub = null; }   // llave cambiada: se vuelve a suscribir
      sub = sub || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: aUint8(VAPID) }));
      await pushRegistrar(user.id, user.clave, sub.toJSON(), navigator.userAgent);
      setEstado("activo");
      setMensaje("Listo: te avisaremos cuando llegue una solicitud nueva.");
    } catch (e) {
      console.error("No se pudieron activar las notificaciones", e);
      setMensaje("No se pudieron activar. Revisa tu conexión e inténtalo de nuevo.");
    } finally { setOcupado(false); }
  };

  const desactivar = async () => {
    setOcupado(true); setMensaje("");
    try {
      const reg = await navigator.serviceWorker.getRegistration("/sw.js");
      const sub = reg && (await reg.pushManager.getSubscription());
      if (sub) { await pushBorrar(user.id, user.clave, sub.endpoint); await sub.unsubscribe(); }
      setEstado("inactivo");
      setMensaje("Notificaciones desactivadas en este dispositivo.");
    } catch (e) {
      console.error("No se pudieron desactivar", e);
      setMensaje("No se pudieron desactivar. Inténtalo de nuevo.");
    } finally { setOcupado(false); }
  };

  // Quita la suscripción de este dispositivo y crea otra con la llave actual
  const resuscribir = async () => {
    const reg = await registro();
    const vieja = await reg.pushManager.getSubscription();
    if (vieja) { await pushBorrar(user.id, user.clave, vieja.endpoint).catch(() => {}); await vieja.unsubscribe(); }
    const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: aUint8(VAPID) });
    await pushRegistrar(user.id, user.clave, sub.toJSON(), navigator.userAgent);
  };

  const probar = async () => {
    setOcupado(true); setMensaje("");
    try {
      let r = await pushPrueba(user.id, user.clave);
      // El servicio de push rechazó la llave de esta suscripción (se creó con otra): se rehace una vez y se reintenta
      if (!r.enviados && (r.errores || []).some((e) => /VapidPkHashMismatch|BadJwtToken|InvalidSignature/i.test(e.cuerpo || e.mensaje || ""))) {
        await resuscribir();
        r = await pushPrueba(user.id, user.clave);
      }
      setMensaje(r.enviados ? "Prueba enviada: debería llegarte en unos segundos." : "El servicio de notificaciones rechazó el envío. Desactiva y vuelve a activar.");
    } catch { setMensaje("No se pudo enviar la prueba."); }
    finally { setOcupado(false); }
  };

  // En estado inactivo, el botón del encabezado pide el permiso directamente (es el toque del usuario)
  const alTocar = () => { if (estado === "inactivo") activar(); else setAbierto(true); };
  const activo = estado === "activo";
  const etiqueta = activo ? "Notificaciones activas" : "Activar notificaciones";
  const btn = { borderColor: activo ? "#2E7D5B55" : NARANJA, color: activo ? "#2E7D5B" : NARANJA, background: "white" };
  const parrafo = { color: CARBON, fontSize: 13, lineHeight: 1.45 };

  return (
    <>
      <button type="button" onClick={alTocar} disabled={ocupado || estado === "cargando"} title={etiqueta}
        className="h-8 px-2 rounded-md border flex items-center gap-1.5 text-[11px] font-semibold shrink-0 disabled:opacity-50" style={btn}>
        {activo ? <BellRing size={14} /> : <BellOff size={14} />}
        <span className="hidden sm:inline">{etiqueta}</span>
      </button>
      {mensaje && !abierto && (
        <span className="fixed left-1/2 -translate-x-1/2 bottom-4 z-50 text-xs font-semibold rounded-md px-3 py-2 shadow-lg"
          style={{ background: CARBON, color: "white" }}>{mensaje}</span>
      )}
      {abierto && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-3" style={{ background: "rgba(0,0,0,.45)" }} onClick={() => setAbierto(false)}>
          <div className="w-full max-w-sm rounded-lg bg-white p-4 space-y-3" style={{ border: `1px solid ${LINEA}` }} onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <p className="font-bold text-sm" style={{ color: CARBON }}>Notificaciones</p>
              <button type="button" onClick={() => setAbierto(false)} aria-label="Cerrar"><X size={16} color={GRIS} /></button>
            </div>
            {estado === "ios-instalar" && (
              <p style={parrafo}>En iPhone las notificaciones solo funcionan con la app instalada. Toca <b>Compartir</b> (el cuadro con la flecha) y luego <b>Agregar a pantalla de inicio</b>. Abre la app desde ese ícono y vuelve aquí para activarlas. Requiere iOS 16.4 o superior.</p>
            )}
            {estado === "sin-soporte" && <p style={parrafo}>Este navegador no admite notificaciones push. Prueba con Chrome (Android) o instala la app en la pantalla de inicio (iPhone).</p>}
            {estado === "denegado" && <p style={parrafo}>Las notificaciones están bloqueadas para esta app. Para activarlas, permítelas en los ajustes del navegador o del sistema y recarga la página.</p>}
            {estado === "inactivo" && (
              <button type="button" onClick={() => { setAbierto(false); activar(); }} className="w-full py-2.5 rounded-md text-sm font-semibold text-white" style={{ background: NARANJA }}>
                Activar notificaciones
              </button>
            )}
            {estado === "activo" && (
              <>
                <p style={parrafo}>Las notificaciones están <b>activas en este dispositivo</b>. Te avisaremos cuando un cliente genere una solicitud en tus sedes.</p>
                <div className="flex gap-2">
                  <button type="button" disabled={ocupado} onClick={probar} className="flex-1 py-2 rounded-md text-xs font-semibold border disabled:opacity-50" style={{ borderColor: NARANJA, color: NARANJA }}>Enviar prueba</button>
                  <button type="button" disabled={ocupado} onClick={desactivar} className="flex-1 py-2 rounded-md text-xs font-semibold border disabled:opacity-50" style={{ borderColor: LINEA, color: CARBON }}>Desactivar</button>
                </div>
              </>
            )}
            {mensaje && <p className="text-xs font-semibold" style={{ color: "#2E7D5B" }}>{mensaje}</p>}
          </div>
        </div>
      )}
    </>
  );
}
