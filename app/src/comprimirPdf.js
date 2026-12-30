/* Compresión de PDF en el navegador: se redibuja cada página como imagen.
   Solo se usa con archivos grandes; el texto deja de poder seleccionarse.
   Se carga aparte (import dinámico) para no pesar en el arranque de la app. */
import * as pdfjs from "pdfjs-dist/legacy/build/pdf.mjs";
// Como ?worker sale en un .js: algunos hostings no sirven bien los .mjs
import TrabajadorPdf from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?worker";
import { jsPDF } from "jspdf";

const PAGINAS_MAX = 150;
const INTENTOS = [{ lado: 1700, calidad: 0.68 }, { lado: 1300, calidad: 0.55 }];

async function redibujar(doc, { lado, calidad }, onProgreso) {
  let salida = null;
  const lienzo = document.createElement("canvas");
  for (let n = 1; n <= doc.numPages; n++) {
    onProgreso?.(`Comprimiendo página ${n} de ${doc.numPages}…`);
    const pagina = await doc.getPage(n);
    const base = pagina.getViewport({ scale: 1 });   // en puntos
    const escala = Math.min(lado / Math.max(base.width, base.height), 3);
    const vista = pagina.getViewport({ scale: escala });
    lienzo.width = Math.ceil(vista.width);
    lienzo.height = Math.ceil(vista.height);
    await pagina.render({ canvas: lienzo, viewport: vista, background: "#fff" }).promise;
    const formato = [base.width, base.height];
    const orientacion = base.width > base.height ? "l" : "p";
    if (!salida) salida = new jsPDF({ unit: "pt", format: formato, orientation: orientacion, compress: true });
    else salida.addPage(formato, orientacion);
    salida.addImage(lienzo.toDataURL("image/jpeg", calidad), "JPEG", 0, 0, base.width, base.height, undefined, "FAST");
    pagina.cleanup();
  }
  return salida.output("blob");
}

/* Devuelve un PDF que no pase de "maximo" bytes, o lanza un error explicando por qué. */
export async function comprimirPdf(archivo, maximo, onProgreso) {
  if (!pdfjs.GlobalWorkerOptions.workerPort) pdfjs.GlobalWorkerOptions.workerPort = new TrabajadorPdf();
  const recursos = new URL(`${import.meta.env.BASE_URL}pdfjs/`, document.baseURI).href;
  const tarea = pdfjs.getDocument({
    data: new Uint8Array(await archivo.arrayBuffer()),
    wasmUrl: `${recursos}wasm/`,                  // imágenes de PDF escaneados (JBIG2, JPEG 2000)
    standardFontDataUrl: `${recursos}standard_fonts/`,
  });
  try {
    const doc = await tarea.promise;
    if (doc.numPages > PAGINAS_MAX) throw new Error(`Tiene ${doc.numPages} páginas y pesa demasiado: divídelo en partes.`);
    for (const intento of INTENTOS) {
      const blob = await redibujar(doc, intento, onProgreso);
      if (blob.size <= maximo) return blob;
    }
    throw new Error("Ni comprimido baja del límite: divídelo en partes.");
  } finally {
    await tarea.destroy();
  }
}
