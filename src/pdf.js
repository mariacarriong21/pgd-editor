/* ------------------------------------------------------------------
   Exportar el plan a PDF e importarlo de vuelta.

   El PDF es un documento normal y a la vez lleva el modelo dentro. Al
   reimportarlo no se lee el texto impreso: se extrae el JSON.

   Se imprime por los apartados de la plantilla de plan de gestión de
   datos de Horizon Europe, citados por su título y no por su número,
   porque la Comisión los renumera al revisar la plantilla.

   El modelo va por duplicado dentro del fichero:

     1. Como adjunto del PDF, que es la forma estándar. Quien lo abra en
        un lector con panel de adjuntos verá «plan-gestion-datos.json».
     2. En base64 en el diccionario de información, entre dos marcas y
        SIN COMPRIMIR. Esa es la copia que se lee al reimportar, y no
        depende de cómo una versión concreta de la biblioteca serialice
        los adjuntos.

   Se usa base64 porque su alfabeto no contiene ninguno de los
   caracteres que el formato PDF trata de forma especial —paréntesis y
   barras invertidas—, así que el texto sobrevive intacto sea cual sea
   el contenido del plan.
   ------------------------------------------------------------------ */
(function (global) {
  'use strict';

  var MARCA_INI = '%%PGD1%%';
  var MARCA_FIN = '%%/PGD1%%';

  function aBase64(txt) {
    var bytes = new TextEncoder().encode(txt), s = '';
    for (var i = 0; i < bytes.length; i++) { s += String.fromCharCode(bytes[i]); }
    return btoa(s);
  }
  function deBase64(b64) {
    var s = atob(b64), bytes = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) { bytes[i] = s.charCodeAt(i); }
    return new TextDecoder('utf-8').decode(bytes);
  }

  /* Se recorre por codigo de caracter en vez de con una clase de la
     expresion regular: el rango de control no se puede escribir dentro
     de un literal sin meter los caracteres de control en el fichero.
     Los tabuladores pasan a espacio para no fusionar palabras pegadas
     desde hojas de cálculo o procesadores de texto. */
  function sinControl(t) {
    var r = "";
    for (var i = 0; i < t.length; i++) {
      var c = t.charCodeAt(i);
      if (c === 9) { r += " "; continue; }
      if (c < 32 || c === 127) { continue; }
      r += t.charAt(i);
    }
    return r;
  }

  function seguro(s) {
    return sinControl(String(s == null ? "" : s));
  }

  function etiqueta(lista, v) {
    for (var i = 0; i < lista.length; i++) {
      if (lista[i].v === v) { return lista[i].v ? lista[i].t : ''; }
    }
    return '';
  }
  function tresT(v) { return v === 'yes' ? 'Sí' : v === 'no' ? 'No' : 'Sin determinar'; }

  /* ================================================================
     El lienzo: las primitivas de dibujo, que no saben nada del plan.
     ================================================================ */
  /* DejaVu Sans, incrustada y subconjuntada: solo viajan en el PDF los
     glifos que el plan usa, de modo que el fichero crece unos 50 KB.
     Cubre el alfabeto griego, los símbolos matemáticos y las unidades,
     que es lo que un plan biomédico escribe y las fuentes estándar no
     saben representar.

     Si no se puede cargar una fuente, se detiene la exportación en lugar
     de generar un PDF que pierda símbolos del contenido. */
  var FUENTES = [
    ['reg', 'vendor/fuentes/DejaVuSans.ttf', 'Helvetica'],
    ['neg', 'vendor/fuentes/DejaVuSans-Bold.ttf', 'HelveticaBold'],
    ['ita', 'vendor/fuentes/DejaVuSans-Oblique.ttf', 'HelveticaOblique']
  ];

  async function cargarFuentes(pdf) {
    var f = {};
    if (!global.fontkit) { throw new Error('No se ha podido cargar el soporte de fuentes Unicode (fontkit).'); }
    pdf.registerFontkit(global.fontkit);
    for (var i = 0; i < FUENTES.length; i++) {
      var url = (global.location && global.location.href)
        ? new URL(FUENTES[i][1], global.location.href).toString()
        : FUENTES[i][1];
      var respuesta = await fetch(url);
      if (!respuesta.ok) {
        throw new Error('No se ha podido cargar la fuente Unicode «' + FUENTES[i][1] + '».');
      }
      f[FUENTES[i][0]] = await pdf.embedFont(await respuesta.arrayBuffer(), { subset: true });
    }
    return f;
  }

  async function lienzo(pdf, L) {
    var fuentes = await cargarFuentes(pdf);
    var reg = fuentes.reg, neg = fuentes.neg, ita = fuentes.ita;

    var A4 = [595.28, 841.89];
    var MX = 62, MY = 62, ANCHO = A4[0] - MX * 2;
    var ALTO_DIAGRAMA_MAX = A4[1] - MY * 2 - 96;
    var TINTA = L.rgb(0.08, 0.13, 0.12);
    var SUAVE = L.rgb(0.42, 0.48, 0.47);
    var TENUE = L.rgb(0.62, 0.68, 0.67);
    var ACENTO = L.rgb(0.06, 0.42, 0.39);
    var FALTA = L.rgb(0.62, 0.35, 0.30);
    /* Fondo oscuro y letra blanca en lo que es estructura: títulos de
       apartado, cabeceras de tabla y cabecera de cada caja. */
    var BANDA = L.rgb(0.12, 0.21, 0.20);
    var BLANCO = L.rgb(1, 1, 1);

    var pagina, y;

    function escalaDiagrama(esq) {
      if (!esq || !esq.ancho) { return 1; }
      return Math.min(1, ANCHO / esq.ancho, esq.alto > 0 ? ALTO_DIAGRAMA_MAX / esq.alto : 1);
    }

    function partir(texto, fuente, tam, ancho) {
      var lineas = [];
      /* Se parte por salto de línea ANTES de sanear: seguro() elimina los
         caracteres de control, el \n entre ellos, y si se hiciera al revés
         los párrafos se fundirían y la última palabra de uno quedaría
         pegada a la primera del siguiente. */
      String(texto == null ? '' : texto).split(/\r\n|\r|\n/).forEach(function (parrafo) {
        var palabras = seguro(parrafo).split(/\s+/).filter(Boolean);
        if (!palabras.length) { lineas.push(''); return; }
        var linea = '';
        palabras.forEach(function (p) {
          /* Una palabra más ancha que la caja —una URL, un DOI— no se
             puede colocar entera sin salirse del papel: se trocea con
             búsqueda binaria y respetando pares sustitutos UTF-16. */
          while (fuente.widthOfTextAtSize(p, tam) > ancho) {
            var lo = 1, hi = p.length;
            while (lo < hi) {
              var mid = (lo + hi + 1) >> 1;
              if (fuente.widthOfTextAtSize(p.slice(0, mid), tam) <= ancho) { lo = mid; }
              else { hi = mid - 1; }
            }
            var corte = lo;
            if (corte > 1 && corte < p.length) {
              var cod = p.charCodeAt(corte - 1);
              if (cod >= 0xD800 && cod <= 0xDBFF) { corte--; }
            } else if (corte === 1 && p.length >= 2) {
              var cod0 = p.charCodeAt(0);
              if (cod0 >= 0xD800 && cod0 <= 0xDBFF) { corte = 2; }
            }
            if (linea) { lineas.push(linea); linea = ''; }
            lineas.push(p.slice(0, corte));
            p = p.slice(corte);
          }
          if (!p) { return; }
          var prueba = linea ? linea + ' ' + p : p;
          if (fuente.widthOfTextAtSize(prueba, tam) > ancho && linea) {
            lineas.push(linea); linea = p;
          } else { linea = prueba; }
        });
        if (linea) { lineas.push(linea); }
      });
      return lineas;
    }

    var api = {
      ANCHO: ANCHO, MX: MX,
      TINTA: TINTA, SUAVE: SUAVE, TENUE: TENUE, ACENTO: ACENTO, FALTA: FALTA,
      nuevaPagina: function () { pagina = pdf.addPage(A4); y = A4[1] - MY; },
      alto: function (texto, tam, fuente, ancho) {
        return partir(texto, fuente || reg, tam || 10.5, ancho || ANCHO).length * (tam || 10.5) * 1.42;
      },
      altoDiagrama: function (esq) {
        if (!esq || !esq.nodos.length) { return 0; }
        return esq.alto * escalaDiagrama(esq) + 22;
      },
      sitio: function (necesario) {
        if (y - necesario < MY + 30) { api.nuevaPagina(); }
      },
      escribir: function (texto, o) {
        o = o || {};
        var f = o.negrita ? neg : (o.cursiva ? ita : reg);
        var tam = o.tam || 10.5;
        var color = o.color || TINTA;
        var ancho = o.ancho || ANCHO;
        partir(texto, f, tam, ancho).forEach(function (ln) {
          api.sitio(tam * 1.42);
          pagina.drawText(ln, { x: o.x || MX, y: y - tam, size: tam, font: f, color: color });
          y -= tam * 1.42;
        });
      },
      espacio: function (n) { y -= (n || 8); },
      regla: function () {
        api.sitio(14);
        pagina.drawLine({ start: { x: MX, y: y - 4 }, end: { x: MX + ANCHO, y: y - 4 },
          thickness: 0.75, color: L.rgb(0.85, 0.89, 0.88) });
        y -= 14;
      },
      seccion: function (titulo, sub) {
        api.espacio(18);
        api.sitio(58);
        var alto = 19;
        pagina.drawRectangle({ x: MX - 6, y: y - alto + 4, width: ANCHO + 12, height: alto,
          color: BANDA });
        pagina.drawText(seguro(titulo.toUpperCase()),
          { x: MX, y: y - alto + 10, size: 9.5, font: neg, color: BLANCO });
        y -= alto + 6;
        if (sub) { api.escribir(sub, { tam: 9, color: TENUE }); }
        api.espacio(4);
      },
      sub: function (titulo) {
        api.espacio(10);
        api.sitio(24);
        api.escribir(titulo, { negrita: true, tam: 11 });
        api.espacio(3);
      },
      campo: function (et, valor, o) {
        o = o || {};
        var v = String(valor == null ? '' : valor).trim();
        if (!v && o.omitirVacio) { return; }
        api.sitio(28);
        if (et) { api.escribir(et, { negrita: true, tam: 8.5, color: SUAVE }); }
        api.escribir(v || (o.vacio || '— sin cumplimentar —'),
          { tam: 10.5, color: v ? TINTA : FALTA });
        api.espacio(6);
      },
      parrafo: function (texto, o) {
        o = o || {};
        api.escribir(texto, { tam: o.tam || 10.5, color: o.color || TINTA, cursiva: o.cursiva });
        api.espacio(o.espacio === undefined ? 8 : o.espacio);
      },
      /* Una tabla sencilla de anchos proporcionales. Las columnas
         largas se parten en varias líneas y la fila crece con ellas. */
      tabla: function (cabeceras, filas, pesos) {
        var total = pesos.reduce(function (a, b) { return a + b; }, 0);
        var anchos = pesos.map(function (p) { return (p / total) * ANCHO; });
        function fila(celdas, negrita, colorTexto) {
          var trozos = celdas.map(function (c, i) {
            return partir(c, negrita ? neg : reg, 8.5, anchos[i] - 8);
          });
          var n = Math.max.apply(null, trozos.map(function (t) { return t.length; }));
          /* Se pagina línea a línea, como en escribir(). Reservando sitio
             una sola vez para la fila entera, una celda más alta que una
             página se dibujaba por debajo de y=0 y el texto se perdía
             fuera del papel sin dejar rastro. */
          for (var k = 0; k < n; k++) {
            api.sitio(8.5 * 1.4 + 4);
            if (negrita) {
              pagina.drawRectangle({ x: MX - 4, y: y - 8.5 * 1.4 - 2,
                width: ANCHO + 8, height: 8.5 * 1.4 + 4, color: BANDA });
            }
            var x = MX;
            for (var i = 0; i < trozos.length; i++) {
              if (trozos[i][k]) {
                pagina.drawText(trozos[i][k], { x: x + 2, y: y - 8.5, size: 8.5,
                  font: negrita ? neg : reg, color: colorTexto || (negrita ? BLANCO : SUAVE) });
              }
              x += anchos[i];
            }
            y -= 8.5 * 1.4;
          }
          y -= 6;
          pagina.drawLine({ start: { x: MX, y: y + 2 }, end: { x: MX + ANCHO, y: y + 2 },
            thickness: 0.5, color: L.rgb(0.88, 0.91, 0.90) });
          y -= 4;
        }
        api.espacio(4);
        fila(cabeceras, true);
        filas.forEach(function (f) { fila(f, false); });
        api.espacio(6);
      },
      /* Las indicaciones de la plantilla europea, en cursiva sobre cada
         respuesta. */
      pregunta: function (texto) {
        api.espacio(7);
        api.sitio(26);
        api.escribir(texto, { tam: 8.5, color: TENUE, cursiva: true });
        api.espacio(3);
      },
      /* El diagrama de tablas, con la disposición que calcula el
         modelo. Aquí solo se traduce a coordenadas de página: la y del
         modelo crece hacia abajo y la del PDF hacia arriba. */
      diagrama: function (esq) {
        if (!esq.nodos.length) { return; }
        var escala = escalaDiagrama(esq);
        var alto = esq.alto * escala;
        api.espacio(6);
        api.sitio(alto + 16);
        var cima = y;
        function PX(vx) { return MX + vx * escala; }
        function PY(vy) { return cima - vy * escala; }
        function tam(n) { return Math.max(5.2, n * escala); }

        esq.aristas.forEach(function (ar) {
          pagina.drawLine({ start: { x: PX(ar.x1), y: PY(ar.y1) },
            end: { x: PX(ar.x2), y: PY(ar.y2) }, thickness: 0.8, color: TENUE });
          var dx = ar.x2 > ar.x1 ? -1 : 1;
          [-2.6, 2.6].forEach(function (d) {
            pagina.drawLine({ start: { x: PX(ar.x2), y: PY(ar.y2) },
              end: { x: PX(ar.x2) + dx * 6 * escala, y: PY(ar.y2) + d * escala },
              thickness: 0.8, color: TENUE });
          });
          if (ar.texto) {
            var et = seguro(ar.texto), t6 = tam(6.5);
            pagina.drawText(et, {
              x: PX((ar.x1 + ar.x2) / 2) - reg.widthOfTextAtSize(et, t6) / 2,
              y: PY((ar.y1 + ar.y2) / 2) + 2.5, size: t6, font: reg, color: SUAVE });
          }
        });

        esq.nodos.forEach(function (n) {
          /* cuerpo, banda de cabecera y marco, en ese orden */
          pagina.drawRectangle({ x: PX(n.x), y: PY(n.y + n.h),
            width: n.w * escala, height: n.h * escala, color: L.rgb(1, 1, 1) });
          pagina.drawRectangle({ x: PX(n.x), y: PY(n.y + 19),
            width: n.w * escala, height: 19 * escala, color: BANDA });
          pagina.drawRectangle({ x: PX(n.x), y: PY(n.y + n.h),
            width: n.w * escala, height: n.h * escala,
            borderWidth: 0.7, borderColor: TENUE });

          var t65 = tam(6.5), t75 = tam(7.5);
          var codT = seguro(n.cod);
          pagina.drawText(codT, { x: PX(n.x + 9), y: PY(n.y + 13),
            size: t65, font: neg, color: L.rgb(0.78, 0.85, 0.83) });
          pagina.drawText(seguro(n.nombre),
            { x: PX(n.x + 9) + neg.widthOfTextAtSize(codT, t65) + 5,
              y: PY(n.y + 13), size: t75, font: neg, color: BLANCO });
          n.granoLineas.forEach(function (ln, k) {
            pagina.drawText(seguro(ln), { x: PX(n.x + 9), y: PY(n.y + 32 + k * 10),
              size: t65, font: reg, color: n.grano ? TINTA : FALTA });
          });
          pagina.drawText(seguro(n.columnas ? n.columnas + ' columnas' : 'sin columnas'),
            { x: PX(n.x + 9), y: PY(n.y + 52), size: tam(6), font: reg, color: SUAVE });
        });

        y = cima - alto - 12;
      },
      nota: function (texto) {
        api.espacio(4);
        api.escribir(texto, { tam: 9, color: TENUE, cursiva: true });
        api.espacio(8);
      },
      pendiente: function (texto) {
        api.sitio(24);
        api.escribir('[ Pendiente ]  ' + texto, { tam: 9.5, color: FALTA, cursiva: true });
        api.espacio(8);
      },
      pie: function (x_pgd, formatoT) {
        var n = pdf.getPageCount();
        pdf.getPages().forEach(function (p, i) {
          p.drawText(seguro('Versión ' + x_pgd.version + ' · ' + (x_pgd.fecha_version || '') +
            '    ·    ' + formatoT + '    ·    página ' + (i + 1) + ' de ' + n),
            { x: MX, y: MY - 26, size: 7.5, font: reg, color: SUAVE });
          p.drawText(seguro('Este PDF lleva incorporado el plan en formato RDA; puede volver a abrirse en el editor.'),
            { x: MX, y: MY - 37, size: 7.5, font: reg, color: TENUE });
        });
      }
    };
    return api;
  }

  /* ================================================================
     Disposición «ec»: los apartados de la plantilla de la Comisión.
     Se citan por su título, nunca por su número: la Comisión los
     renumera al revisar la plantilla y las referencias numéricas
     quedarían desfasadas.
     ================================================================ */
  /* Qué responde el plan a cada indicación del formulario europeo. La
     clave es el identificador que genera `preguntas-ec.js` leyendo el
     DOCX oficial. Una indicación sin respuesta sale marcada. */
  function nombreTabla(doc, id) {
    var e = global.Modelo.tablasDelPlan(doc).filter(function (x) { return x.tabla.id === id; })[0];
    return e ? e.cod + ' · ' + (e.tabla.nombre || e.tabla.id) : id;
  }

  /* La estructura de los conjuntos tabulares: el diagrama y, debajo,
     la definición de cada tabla. Solo aparece si se ha descrito. */
  function estructuraEC(a, doc) {
    var esq = global.Modelo.esquema(doc);
    if (!esq.nodos.length) { return; }
    /* Evita dejar el subtítulo huérfano al pie de una página antes del diagrama. */
    a.sitio(42 + a.altoDiagrama(esq));
    a.sub('Estructura de los conjuntos tabulares');
    a.diagrama(esq);
    global.Modelo.tablasDelPlan(doc).forEach(function (e) {
      var t = e.tabla;
      var frase = 'Una fila es ' + (String(t.grano || '').trim() || '— sin declarar —');
      if (String(t.clave || '').trim()) { frase += '. Identificada por ' + t.clave; }
      if (t.enlace && t.enlace.con) {
        frase += '. Se une con ' + nombreTabla(doc, t.enlace.con) +
          (t.enlace.por ? ' por ' + t.enlace.por : '');
      }
      a.campo(e.cod + ' · ' + (t.nombre || t.id), frase + '.');
      if ((t.columnas || []).length) {
        a.tabla(['Columna', 'Tipo', 'Qué contiene'], t.columnas.map(function (c) {
          return [c.n || '—', etiqueta(global.Modelo.TIPOS, c.tipo) || '—', c.d || ''];
        }), [30, 16, 54]);
      }
    });
  }

  function respuestasEC(a, doc) {
    var d = doc.dmp, x = doc.x_pgd, M = global.Modelo;
    var hay = d.dataset.length > 0;

    /* Un campo de cada conjunto, uno debajo de otro. */
    function porConjunto(campo, vacio) {
      return function () {
        if (!hay) { return a.campo('', '', { vacio: 'El plan no declara ningún conjunto de datos.' }); }
        var algo = false;
        d.dataset.forEach(function (c) {
          var v = typeof campo === 'function' ? campo(c) : c[campo];
          if (!String(v || '').trim()) { return; }
          algo = true;
          a.campo(c.dataset_id.identifier + ' · ' + (c.title || 'sin nombre'), v);
        });
        if (!algo) { a.campo('', '', { vacio: vacio || '— sin cumplimentar para ningún conjunto —' }); }
      };
    }
    /* Los conjuntos en una tabla: es la forma en que las diferencias
       entre ellos quedan a la vista, que es de lo que trata el plan. */
    function tablaDe(cabeceras, cols, pesos) {
      return function () {
        if (!hay) { return a.campo('', '', { vacio: 'El plan no declara ningún conjunto de datos.' }); }
        a.tabla(cabeceras, d.dataset.map(function (c) {
          return [c.dataset_id.identifier, c.title || 'sin nombre'].concat(
            cols.map(function (f) { return f(c) || '—'; }));
        }), pesos);
      };
    }
    function texto(valor, vacio) {
      return function () { a.campo('', valor, { vacio: vacio }); };
    }
    function campos(lista) {
      return function () {
        lista.forEach(function (par) { a.campo(par[0], par[1], { vacio: par[2] }); });
      };
    }
    function fijo(txt) { return function () { a.parrafo(txt); }; }
    var muestrasHay = x.x_muestras_hay === 'si';

    return {
      /* --- Resumen de los datos ------------------------------------------------
         El orden es el del formulario de la Comisión, que empieza por la
         reutilización y no por los formatos. */
      ds1: function () {
        var r = d.dataset.filter(function (c) {
          return ['reutilizado', 'cedido', 'asistencial'].indexOf(c.x_origen) >= 0;
        });
        if (!hay) { return a.campo('', '', { vacio: 'El plan no declara ningún conjunto de datos.' }); }
        if (!r.length) {
          var declarados = d.dataset.filter(function (c) { return String(c.x_origen || '').trim(); }).length;
          if (!declarados) {
            return a.campo('', '', { vacio: '— sin declarar el origen de los conjuntos de datos —' });
          }
          if (declarados < d.dataset.length) {
            return a.parrafo('No se declara reutilización de datos preexistentes en los conjuntos con origen indicado (quedan conjuntos sin declarar su origen).');
          }
          return a.parrafo('El proyecto no reutiliza datos preexistentes: todos los conjuntos se recogen de nuevo o se derivan de los recogidos.');
        }
        r.forEach(function (c) {
          a.campo(c.dataset_id.identifier + ' · ' + (c.title || 'sin nombre'),
            etiqueta(M.ORIGEN, c.x_origen) +
            (c.x_sistema ? '. Procedencia: ' + c.x_sistema + '.' : '.') +
            (c.description ? ' ' + c.description : ''));
        });
      },
      ds2: tablaDe(['Id', 'Conjunto', 'Formato'], [function (c) { return c.x_formato; }], [8, 62, 30]),
      ds3: texto(d.description),
      ds4: tablaDe(['Id', 'Conjunto', 'Volumen'], [function (c) { return c.x_volumen; }], [8, 48, 44]),
      ds5: porConjunto(function (c) {
        return [etiqueta(M.ORIGEN, c.x_origen), c.x_sistema].filter(Boolean).join('. ');
      }),
      ds6: porConjunto('x_utilidad'),

      /* --- Datos localizables --------------------------------------- */
      f1: fijo('Sí. El identificador permanente lo asigna el repositorio en el momento del depósito; el repositorio previsto de cada conjunto figura en «Datos accesibles».'),
      f2: texto(x.x_esquema),
      f3: tablaDe(['Id', 'Conjunto', 'Términos de búsqueda'],
        [function (c) { return (c.keyword || []).join(', '); }], [8, 34, 58]),
      f4: fijo('Sí. Los metadatos quedan en el catálogo del repositorio elegido, que los expone para su recolección e indización por terceros.'),

      /* --- Datos accesibles ------------------------------------- */
      ac1: porConjunto('x_repositorio', '— sin repositorio decidido para ningún conjunto —'),
      ac2: texto(x.x_gestiones),
      ac3: function () {
        a.parrafo('Sí: el repositorio asigna a cada depósito un identificador permanente y lo resuelve al objeto digital. Los repositorios previstos son:');
        porConjunto('x_repositorio', '— sin repositorio decidido para ningún conjunto —')();
      },
      ac4: function () {
        if (!hay) { return a.campo('', '', { vacio: 'El plan no declara ningún conjunto de datos.' }); }
        a.tabla(['Id', 'Conjunto', 'Acceso'],
          d.dataset.map(function (c) {
            return [c.dataset_id.identifier, c.title || 'sin nombre',
              etiqueta(M.DESTINO, c.x_destino) || 'sin decidir'];
          }), [8, 55, 37]);
        var alguna = false;
        d.dataset.forEach(function (c) {
          if (c.x_destino && c.x_destino !== 'open' && String(c.x_justificacion || '').trim()) {
            alguna = true;
            a.campo('Motivo de la restricción · ' + c.dataset_id.identifier, c.x_justificacion);
          }
        });
        if (!alguna) {
          var restringidos = d.dataset.filter(function (c) {
            return c.x_destino && c.x_destino !== 'open';
          });
          if (restringidos.length) {
            a.campo('', '', { vacio: '— falta el motivo de la restricción, y es lo que el formulario pide separar entre razones legales y decisión propia —' });
          }
        }
        a.campo('Declaración de disponibilidad prevista', x.x_disponibilidad, { omitirVacio: true });
      },
      ac5: texto(x.x_embargo, '— no se declara embargo alguno —'),
      ac6: fijo('Sí. Los conjuntos abiertos quedan accesibles por el protocolo normalizado del repositorio, libre y gratuito. Los de acceso controlado se obtienen por el procedimiento de solicitud descrito a continuación, sin que ello altere el protocolo de acceso a los metadatos, que es el mismo y abierto.'),
      ac7: texto(x.x_procedimiento),
      ac8: texto(x.x_procedimiento),
      ac9: texto(x.x_procedimiento),
      ac10: fijo('Sí. Los metadatos se publican bajo la dedicación al dominio público CC0, conforme al acuerdo de subvención, e incluyen la información necesaria para localizar los datos y solicitar el acceso cuando este sea controlado.'),
      ac11: function () {
        tablaDe(['Id', 'Conjunto', 'Plazo', 'Lo fija'],
          [function (c) { return c.x_plazo; }, function (c) { return c.x_plazo_norma; }], [8, 30, 29, 33])();
        a.campo('Custodia una vez terminado el proyecto', x.x_custodia_larga);
        a.parrafo('El registro con los metadatos permanece en el catálogo del repositorio aunque los ficheros dejen de estar disponibles.');
      },
      ac12: texto(x.x_software_lectura),

      /* --- Datos interoperables ---------------------------------- */
      io1: porConjunto(function (c) {
        return [c.x_formato, c.x_vocabularios].filter(Boolean).join('. ');
      }),
      io2: texto(x.x_ontologias, '— no se generan vocabularios propios —'),
      io3: function () {
        a.campo('', x.x_referencias);
        var enlaces = M.tablasDelPlan(doc).filter(function (e) {
          return e.tabla.enlace && e.tabla.enlace.con;
        });
        if (enlaces.length) {
          a.tabla(['Tabla', 'Se une con', 'Por'], enlaces.map(function (e) {
            return [e.cod + ' · ' + (e.tabla.nombre || e.tabla.id),
              nombreTabla(doc, e.tabla.enlace.con), e.tabla.enlace.por || '—'];
          }), [34, 42, 24]);
        }
      },

      /* --- Reutilización de los datos --------------------------------------- */
      ru1: function () {
        porConjunto('x_diccionario')();
        estructuraEC(a, doc);
      },
      ru2: porConjunto('x_licencia', '— sin licencia decidida para ningún conjunto —'),
      ru3: porConjunto('x_utilidad'),
      ru4: texto(x.x_nombrado),
      ru5: porConjunto('data_quality_assurance'),
      ru6: fijo('Los resultados distintos de los datos figuran en «Otros resultados de investigación»; la asignación de recursos, en «Asignación de recursos»; la seguridad, en «Seguridad de los datos»; y las cuestiones éticas y legales, en «Aspectos éticos».'),

      /* --- Otros resultados de investigación ------------------------------------- */
      or1: function () {
        a.campo('Software y código de análisis', x.x_software);
        a.campo('Protocolos y procedimientos', x.x_protocolos);
        a.campo('Materiales y otros resultados físicos', x.x_materiales);
        a.campo('Muestras biológicas', muestrasHay
          ? [x.x_muestras_tipos, x.x_muestras_lugar].filter(Boolean).join(' ')
          : (x.x_muestras_hay === 'no' ? 'El proyecto no maneja muestras biológicas.' : ''),
          { vacio: '— falta declarar si el proyecto maneja muestras biológicas —' });
        if (muestrasHay) {
          a.campo('Qué ampara la obtención y el uso de las muestras', x.x_muestras_consentimiento);
          a.campo('Quién custodia el vínculo entre la muestra y el dato', x.x_muestras_vinculo);
        }
      },
      or2: campos([
        ['Dónde se depositarán', x.x_otros_deposito],
        ['Con qué licencia', x.x_otros_licencia],
        ['Destino de las muestras al terminar',
          muestrasHay ? x.x_muestras_destino : (x.x_muestras_hay === 'no' ? 'No procede.' : ''),
          '— falta declarar si el proyecto maneja muestras biológicas —']
      ]),

      /* --- Asignación de recursos ------------------------------------ */
      re1: texto(x.x_coste),
      re2: texto(x.x_cobertura),
      re3: function () {
        var orcid = d.contact.contact_id && String(d.contact.contact_id.identifier || '').trim();
        a.campo('Responsable del plan',
          [d.contact.name, d.contact.mbox, orcid ? 'ORCID ' + orcid : ''].filter(Boolean).join(' · '));
        a.campo('Reparto de tareas', x.x_reparto);
        a.campo('Si alguien deja el proyecto', x.x_relevo);
        porConjunto('x_responsable', '— sin responsable nombrado por conjunto —')();
      },
      re4: function () {
        a.campo('Quién custodia los datos cuando el proyecto termina', x.x_custodia_larga);
        tablaDe(['Id', 'Conjunto', 'Plazo', 'Lo fija'],
          [function (c) { return c.x_plazo; }, function (c) { return c.x_plazo_norma; }], [8, 30, 29, 33])();
        a.campo('Coste previsto y con qué se cubre',
          [x.x_coste, x.x_cobertura].filter(Boolean).join(' '));
        a.campo('Bloqueo y disposición final',
          [x.x_bloqueo, x.x_borrado].filter(Boolean).join(' '));
      },

      /* --- Seguridad de los datos ---------------------------------------------- */
      se1: function () {
        tablaDe(['Id', 'Conjunto', 'Dónde reside', 'Administra'],
          [function (c) { return c.x_emplazamiento; }, function (c) { return c.x_administra; }],
          [8, 28, 35, 29])();
        porConjunto('x_respaldo', '— sin copias de seguridad declaradas —')();
        a.campo('Transferencia fuera de su sistema', x.x_transferencia);
        a.campo('Medios que no se utilizarán', x.x_no_usar);
      },
      se2: porConjunto('x_repositorio', '— sin repositorio decidido para ningún conjunto —'),

      /* --- Aspectos éticos ------------------------------------------------------ */
      et1: function () {
        a.campo('Comité de ética y referencia del dictamen', x.x_comite);
        if (hay) {
          a.tabla(['Id', 'Conjunto', 'Personales', 'Cat. especial', 'Base legal'],
            d.dataset.map(function (c) {
              return [c.dataset_id.identifier, c.title || 'sin nombre',
                tresT(c.personal_data), tresT(c.sensitive_data),
                etiqueta(M.BASE_LEGAL, c.x_base_legal) || '—'];
            }), [8, 22, 15, 16, 39]);
          a.tabla(['Id', 'Conjunto', 'Identificabilidad'],
            d.dataset.map(function (c) {
              return [c.dataset_id.identifier, c.title || 'sin nombre',
                etiqueta(M.IDENTIFICABILIDAD, c.x_identificabilidad) || '—'];
            }), [8, 42, 50]);
          d.dataset.forEach(function (c) {
            if (String(c.x_intrinseca || '').trim()) {
              a.campo('Identificabilidad intrínseca · ' + c.dataset_id.identifier + ' · ' + (c.title || 'sin nombre'), c.x_intrinseca);
            }
          });
          porConjunto('x_seudonimizacion', '— sin declarar la custodia de la clave —')();
        }
        a.campo('Evaluación de impacto en protección de datos', etiqueta(M.EIPD, x.x_eipd));
        a.campo('Cesiones a terceros y encargados de tratamiento', x.x_cesiones);
        a.campo('Transferencias fuera del Espacio Económico Europeo', x.x_transferencias);
      },
      et2: function () {
        a.campo('Qué cubre el consentimiento y qué no', x.x_consentimiento);
        var conBase = d.dataset.filter(function (c) { return c.x_base_legal && c.x_base_legal !== 'no-personal'; });
        if (!hay || !conBase.length) { return; }
        var algo = false;
        conBase.forEach(function (c) {
          if (!String(c.x_alcance || '').trim()) { return; }
          algo = true;
          a.campo(c.dataset_id.identifier + ' · ' + (c.title || 'sin nombre'), c.x_alcance);
        });
        if (!algo) {
          a.campo('', '', { vacio: '— sin declarar el alcance del permiso por conjunto —' });
        }
      },

      /* --- Otras cuestiones ------------------------------------------------ */
      oi1: texto(x.institucion
        ? 'Se siguen los procedimientos de gestión de datos de ' + x.institucion +
          (String(x.x_esquema || '').trim() ? ', y el esquema de metadatos indicado en «Datos localizables».' : '.')
        : '', '— falta la institución responsable, que es de quien dependen esos procedimientos —')
    };
  }

  function disposicionEC(a, doc) {
    var d = doc.dmp, x = doc.x_pgd;
    var bloques = global.PREGUNTAS_EC || [];
    var resp = respuestasEC(a, doc);

    a.nuevaPagina();
    a.escribir('PLAN DE GESTIÓN DE DATOS', { negrita: true, tam: 9.5, color: a.ACENTO });
    a.espacio(10);
    a.escribir(d.title || 'Sin título', { negrita: true, tam: 21 });
    a.espacio(6);
    a.escribir('Versión ' + x.version + ' · ' + (x.fecha_version || '') +
      ' · ' + (x.estado === 'cerrada' ? 'versión cerrada' : 'borrador'),
      { tam: 11, color: a.SUAVE });
    a.espacio(6);
    var fu = d.project[0] && d.project[0].funding && d.project[0].funding[0];
    var estFin = fu && fu.funding_status ? etiqueta(global.Modelo.ESTADO_FINANCIACION, fu.funding_status) : '';
    var finT = fu && fu.name ? (estFin ? fu.name + ' (' + estFin + ')' : fu.name) : estFin;
    a.escribir([finT, d.dmp_id.identifier, x.institucion]
      .filter(Boolean).join('  ·  '), { tam: 10, color: a.SUAVE });
    a.espacio(14);
    a.regla();
    a.nota('Plan organizado según la plantilla de plan de gestión de datos de Horizon Europe. En cursiva figuran las indicaciones de la plantilla de la Comisión Europea, traducidas al castellano; el original, en inglés, se publica en el Portal de Financiación y Licitaciones. Los apartados se citan por su título y no por su número, porque la Comisión los renumera al revisar la plantilla, que además es recomendada y no obligatoria.');

    var seccionPuesta = null;
    bloques.forEach(function (b) {
      /* se imprime la traducción; el original en inglés queda en
         preguntas-ec.js como referencia */
      var titulo = b.seccion_es || b.seccion;
      if (b.seccion !== seccionPuesta && !b.sub) { a.seccion(titulo); seccionPuesta = b.seccion; }
      else if (b.sub) {
        if (b.seccion !== seccionPuesta) { a.seccion(titulo); seccionPuesta = b.seccion; }
        a.sub(b.sub_es || b.sub);
      }
      b.preguntas.forEach(function (q) {
        a.pregunta(q.t_es || q.t);
        var f = resp[q.id];
        if (f) { f(); }
        else { a.pendiente('Esta indicación del formulario no tiene respuesta en el editor.'); }
      });
    });
  }

  var DISPOSICIONES = {
    ec: { fn: disposicionEC, nombre: 'Formato de la Comisión Europea' }
  };

  /* ================================================================ */

  async function exportar(doc, opciones) {
    opciones = opciones || {};
    var clave = DISPOSICIONES[opciones.formato] ? opciones.formato : 'ec';
    var L = global.PDFLib;
    var pdf = await L.PDFDocument.create();
    var a = await lienzo(pdf, L);

    DISPOSICIONES[clave].fn(a, doc);
    a.pie(doc.x_pgd, DISPOSICIONES[clave].nombre);

    var json = global.Modelo.aJSON(doc);
    await pdf.attach(new TextEncoder().encode(json), 'plan-gestion-datos.json', {
      mimeType: 'application/json',
      description: 'El plan en formato RDA DMP Common Standard. Reimportable en el editor.',
      creationDate: new Date(), modificationDate: new Date()
    });
    var info = pdf.context.lookup(pdf.context.trailerInfo.Info);
    info.set(L.PDFName.of('PGDPlan'), L.PDFString.of(MARCA_INI + aBase64(json) + MARCA_FIN));

    pdf.setTitle(seguro(doc.dmp.title || 'Plan de gestión de datos'));
    pdf.setSubject(seguro('Plan de gestión de datos · versión ' + doc.x_pgd.version +
      ' · ' + DISPOSICIONES[clave].nombre));
    pdf.setCreator('Editor de planes de gestión de datos');
    pdf.setProducer('Editor de planes de gestión de datos');
    pdf.setKeywords(['plan de gestión de datos', 'RDA DMP Common Standard']);

    return await pdf.save({ useObjectStreams: false });
  }

  function extraerMarcado(texto) {
    var i = texto.indexOf(MARCA_INI);
    var j = i === -1 ? -1 : texto.indexOf(MARCA_FIN, i + MARCA_INI.length);
    if (i === -1 || j === -1) { return null; }
    var b64 = texto.slice(i + MARCA_INI.length, j).replace(/\s+/g, '');
    return global.Modelo.desdeJSON(deBase64(b64));
  }

  function extraerAdjunto(pdfDoc, L) {
    var names = pdfDoc.catalog.lookupMaybe(L.PDFName.of('Names'), L.PDFDict);
    var efTree = names && names.lookupMaybe(L.PDFName.of('EmbeddedFiles'), L.PDFDict);
    if (!efTree) { return null; }
    var entradas = [];
    function recorrer(nodo) {
      if (!nodo || typeof nodo.lookupMaybe !== 'function') { return; }
      var arr = nodo.lookupMaybe(L.PDFName.of('Names'), L.PDFArray);
      if (arr) {
        for (var k = 0; k + 1 < arr.size(); k += 2) {
          var nomObj = pdfDoc.context.lookup(arr.get(k));
          var spec = pdfDoc.context.lookup(arr.get(k + 1));
          var nom = nomObj && typeof nomObj.decodeText === 'function' ? nomObj.decodeText() : '';
          entradas.push({ nom: nom, spec: spec });
        }
      }
      var kids = nodo.lookupMaybe(L.PDFName.of('Kids'), L.PDFArray);
      if (kids) {
        for (var m = 0; m < kids.size(); m++) {
          recorrer(pdfDoc.context.lookup(kids.get(m)));
        }
      }
    }
    recorrer(efTree);
    for (var i = 0; i < entradas.length; i++) {
      var spec = entradas[i].spec;
      if (!spec || typeof spec.lookupMaybe !== 'function') { continue; }
      var uf = spec.lookup(L.PDFName.of('UF')) || spec.lookup(L.PDFName.of('F'));
      var fname = (uf && typeof uf.decodeText === 'function' ? uf.decodeText() : '') || entradas[i].nom;
      if (fname !== 'plan-gestion-datos.json') { continue; }
      var ef = spec.lookupMaybe(L.PDFName.of('EF'), L.PDFDict);
      var stream = ef && (pdfDoc.context.lookup(ef.get(L.PDFName.of('UF'))) ||
                          pdfDoc.context.lookup(ef.get(L.PDFName.of('F'))));
      if (!stream) { continue; }
      var bytes = (L.PDFRawStream && stream instanceof L.PDFRawStream)
        ? L.decodePDFRawStream(stream).decode()
        : (typeof stream.getContents === 'function' ? stream.getContents() : null);
      if (!bytes) { continue; }
      return global.Modelo.desdeJSON(new TextDecoder('utf-8').decode(bytes));
    }
    return null;
  }

  /* Lee el JSON de vuelta desde los bytes del PDF. Primero inspecciona la
     estructura real del PDF (soporta flujos de objetos comprimidos al
     re-guardar o firmar fuera del editor, tanto en /Info /PGDPlan como en
     el adjunto estándar plan-gestion-datos.json) y conserva el escaneo
     directo como último respaldo para PDFs ya generados. */
  async function importar(buffer) {
    var bytes = buffer instanceof Uint8Array ? buffer : new Uint8Array(buffer);
    var cabecera = new TextDecoder('latin1').decode(bytes.subarray(0, Math.min(1024, bytes.length)));
    if (cabecera.indexOf('%PDF-') === -1) {
      throw new Error('Este fichero no es un PDF válido.');
    }

    var L = global.PDFLib;
    if (L && L.PDFDocument) {
      try {
        var pdfDoc = await L.PDFDocument.load(bytes, { ignoreEncryption: true });
        var infoRef = pdfDoc.context.trailerInfo && pdfDoc.context.trailerInfo.Info;
        if (infoRef) {
          var info = pdfDoc.context.lookup(infoRef);
          if (info && typeof info.get === 'function') {
            var val = pdfDoc.context.lookup(info.get(L.PDFName.of('PGDPlan')));
            if (val && typeof val.decodeText === 'function') {
              var desdeInfo = extraerMarcado(val.decodeText());
              if (desdeInfo) { return desdeInfo; }
            }
          }
        }
        var desdeAdjunto = extraerAdjunto(pdfDoc, L);
        if (desdeAdjunto) { return desdeAdjunto; }
      } catch (e) {
        /* Si el lector estructural falla sobre un PDF dañado pero válido,
           intentamos aún el respaldo por marcas sin comprimir. */
      }
    }

    var texto = new TextDecoder('latin1').decode(bytes);
    var respaldo = extraerMarcado(texto);
    if (respaldo) { return respaldo; }
    throw new Error('Este PDF no lleva dentro ningún plan. Solo se pueden reabrir los PDF que haya generado este editor.');
  }

  global.PDF = {
    exportar: exportar,
    importar: importar,
    DISPOSICIONES: DISPOSICIONES,
    MARCA_INI: MARCA_INI,
    MARCA_FIN: MARCA_FIN
  };
})(window);
