/* Service worker de Mantenimiento Innova: solo avisos push (no guarda en caché ni cambia cómo carga la app). */
self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

// Llega un aviso: se muestra con título, texto, ícono y la dirección de la solicitud
self.addEventListener("push", (event) => {
  let datos = {};
  try { datos = event.data ? event.data.json() : {}; } catch { datos = { title: "Mantenimiento", body: event.data ? event.data.text() : "" }; }
  const titulo = datos.title || "Mantenimiento";
  event.waitUntil(self.registration.showNotification(titulo, {
    body: datos.body || "",
    icon: "/icon-192.png",
    badge: "/icon-192.png",
    tag: datos.tag || undefined,          // mismo tag = reemplaza el aviso anterior de esa solicitud
    renotify: !!datos.tag,
    data: { url: datos.url || "/", solicitudId: datos.solicitudId || "" },
  }));
});

// Al tocar el aviso: si la app está abierta se lleva a la solicitud; si no, se abre
self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const destino = new URL((event.notification.data && event.notification.data.url) || "/", self.location.origin).href;
  event.waitUntil((async () => {
    const abiertas = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    for (const c of abiertas) {
      if (new URL(c.url).origin === self.location.origin) {
        await c.focus();
        if ("navigate" in c) { try { await c.navigate(destino); } catch { /* se queda donde está */ } }
        return;
      }
    }
    await self.clients.openWindow(destino);
  })());
});
