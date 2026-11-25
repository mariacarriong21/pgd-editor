/* ------------------------------------------------------------------
   Modelo del documento.

   El centro es el RDA DMP Common Standard: un objeto `dmp` con su
   contacto, su proyecto y una lista de `dataset`. Lo que el estándar
   no cubre vive en `x_pgd`, con prefijo, para que el JSON siga siendo
   reconocible por cualquier herramienta que hable RDA.

   No se edita a mano: lo escribe y lo lee la aplicación.
   ------------------------------------------------------------------ */
(function (global) {
  'use strict';

  var ESQUEMA = 'https://github.com/RDA-DMP-Common/RDA-DMP-Common-Standard';

  function hoy() {
    var d = new Date();
    var m = String(d.getMonth() + 1);
    var dia = String(d.getDate());
    return d.getFullYear() + '-' +
      (m.length < 2 ? '0' + m : m) + '-' +
      (dia.length < 2 ? '0' + dia : dia);
  }

  /* Los tres valores que admite el estándar donde pregunta por datos
     personales y sensibles. «unknown» no es un fallo: es una respuesta
     legítima mientras no se haya averiguado. */
  var TRES = [
    { v: 'yes', t: 'Sí' },
    { v: 'no', t: 'No' },
    { v: 'unknown', t: 'Todavía no lo sé' }
  ];

  var ESTADO_FINANCIACION = [
    { v: 'planned', t: 'Previsto, aún no solicitado' },
    { v: 'applied', t: 'Solicitado, pendiente de resolución' },
    { v: 'granted', t: 'Concedido' },
    { v: 'rejected', t: 'Denegado' },
    { v: '', t: 'Sin financiación externa' }
  ];

  function documentoNuevo() {
    return {
      dmp: {
        schema: ESQUEMA,
        title: '',
        description: '',
        language: 'spa',
        created: hoy(),
        modified: hoy(),
        dmp_id: { type: 'other', identifier: '' },
        contact: {
          name: '',
          mbox: '',
          contact_id: { type: 'orcid', identifier: '' }
        },
        project: [{
          title: '',
          description: '',
          start: '',
          end: '',
          funding: [{
            name: '',
            grant_id: { type: 'other', identifier: '' },
            funding_status: ''
          }]
        }],
        dataset: []
      },
      x_pgd: {
        version: '1.0',
        fecha_version: hoy(),
        /* Una versión abierta es un borrador: se puede reexportar las
           veces que haga falta con el mismo número. Una cerrada es la
           que se ha entregado a alguien, y a partir de ahí el número
           solo puede subir. Es lo que permite saber, mirando dos PDF,
           cuál es posterior. */
        estado: 'abierta',
        minima: '',
        maxima: '',
        fecha_minima: '',
        sello: '',
        x_claves_locales: [],
        institucion: '',
        historial: [],
        /* Marca de agua de la numeración actual de los conjuntos. */
        x_ultimo_cd: 0,
        x_ultimo_t: 0
      }
    };
  }

  /* Los identificadores CD1, CD2… se mantienen consecutivos. */
  function siguienteId(doc) {
    var max = (doc.x_pgd && doc.x_pgd.x_ultimo_cd) || 0;
    (doc.dmp.dataset || []).forEach(function (d) {
      var m = /^CD(\d+)$/.exec((d.dataset_id && d.dataset_id.identifier) || '');
      if (m) { max = Math.max(max, parseInt(m[1], 10)); }
    });
    if (doc.x_pgd) { doc.x_pgd.x_ultimo_cd = max + 1; }
    return 'CD' + (max + 1);
  }

  /* La ficha de un conjunto tiene catorce campos, y pedirlos todos de
     golpe la primera vez es la forma más segura de que no se rellene
     ninguno. Por eso van en cuatro niveles: el primero basta para que
     el conjunto exista y se pueda nombrar en el resto del documento;
     los demás se abren cuando hay algo que decir.

     Lo que cabe en el estándar RDA usa sus nombres. Lo que no, lleva
     prefijo `x_`. */
  var NIVELES = [
    { id: 1, titulo: 'Identificación y clasificación',
      pista: 'Con estos cuatro campos el conjunto queda constituido y puede citarse por su identificador en el resto del documento. Son, además, los que el estándar RDA exige.',
      campos: ['title', 'description', 'personal_data', 'sensitive_data'] },
    { id: 2, titulo: 'Procedencia y formato',
      pista: 'El origen condiciona el resto del plan. Un dato preexistente de origen asistencial requiere una habilitación propia y sigue el circuito de autorización que tenga establecido la institución.',
      campos: ['x_origen', 'x_sistema', 'x_formato', 'x_volumen'] },
    { id: 3, titulo: 'Identificabilidad',
      pista: 'Determina la base legal aplicable, el emplazamiento admisible y lo que podrá compartirse. Conviene resolverlo con precisión una vez, porque todo lo demás se apoya en ello.',
      campos: ['x_identificabilidad', 'x_intrinseca', 'x_seudonimizacion'] },
    { id: 4, titulo: 'Documentación para la reutilización',
      pista: 'La ficha describe qué es el conjunto. Las decisiones sobre él —emplazamiento, plazo de conservación y destino— se toman en los apartados 7, 8 y 9, donde los conjuntos se presentan juntos y sus diferencias quedan a la vista.',
      campos: ['keyword', 'data_quality_assurance', 'x_utilidad', 'x_responsable'] },
    { id: 5, titulo: 'Estructura de los datos', opcional: true,
      pista: 'Solo para conjuntos tabulares, y solo si se quiere entrar en ese detalle. Lo que de verdad hace falta es una frase por tabla: qué representa una fila. Sin ella, quien reciba el fichero no sabe si tiene trescientos pacientes o mil doscientas visitas, y cualquier recuento que haga estará mal.',
      campos: [] }
  ];

  /* Los tipos de columna. Deliberadamente pocos: el plan no es un
     esquema de base de datos, y distinguir entre entero y decimal no
     cambia ninguna decisión. */
  var TIPOS = [
    { v: '', t: '—' },
    { v: 'id', t: 'Identificador' },
    { v: 'fecha', t: 'Fecha' },
    { v: 'num', t: 'Numérico' },
    { v: 'cat', t: 'Categórico' },
    { v: 'bin', t: 'Sí / no' },
    { v: 'texto', t: 'Texto libre' },
    { v: 'fichero', t: 'Fichero o ruta' }
  ];

  var ORIGEN = [
    { v: '', t: '—' },
    { v: 'nueva', t: 'Recogida nueva del proyecto' },
    { v: 'asistencial', t: 'Preexistente, de origen asistencial' },
    { v: 'cedido', t: 'Cedido por un tercero' },
    { v: 'reutilizado', t: 'Reutilizado de un proyecto anterior' },
    { v: 'derivado', t: 'Derivado de otros conjuntos de este proyecto' }
  ];

  var IDENTIFICABILIDAD = [
    { v: '', t: '—' },
    { v: 'identificable', t: 'Identificable' },
    { v: 'seudo-accesible', t: 'Seudonimizado, con la clave accesible al equipo' },
    { v: 'seudo-separada', t: 'Seudonimizado, con la clave separada y custodiada por otros' },
    { v: 'anonimo', t: 'Anonimizado' },
    { v: 'no-personal', t: 'No son datos personales' }
  ];

  var DESTINO = [
    { v: '', t: '— sin decidir —' },
    { v: 'open', t: 'Abierto' },
    { v: 'shared', t: 'Acceso controlado, con solicitud' },
    { v: 'closed', t: 'No se comparte' }
  ];

  var SI_NO = [
    { v: '', t: '— sin responder —' },
    { v: 'si', t: 'Sí' },
    { v: 'no', t: 'No' }
  ];

  /* Las cuatro vías que habilitan un tratamiento en investigación
     biomédica. No son alternativas de estilo: cada una arrastra sus
     propias obligaciones y su propio alcance. */
  var BASE_LEGAL = [
    { v: '', t: '— sin decidir —' },
    { v: 'consentimiento', t: 'Consentimiento informado' },
    { v: 'interes-publico', t: 'Interés público en el ámbito de la salud' },
    { v: 'obligacion', t: 'Obligación legal o ejercicio de poderes públicos' },
    { v: 'no-personal', t: 'No procede: no son datos personales' }
  ];

  var EIPD = [
    { v: '', t: '— sin decidir —' },
    { v: 'no', t: 'No procede, y consta por qué' },
    { v: 'pendiente', t: 'Procede, pendiente de realizar' },
    { v: 'hecha', t: 'Realizada' }
  ];

  function conjuntoNuevo(doc) {
    return {
      dataset_id: { type: 'other', identifier: siguienteId(doc) },
      title: '',
      description: '',
      personal_data: 'unknown',
      sensitive_data: 'unknown',
      keyword: [],
      x_origen: '',
      x_sistema: '',
      x_formato: '',
      x_volumen: '',
      x_identificabilidad: '',
      x_intrinseca: '',
      x_seudonimizacion: '',
      data_quality_assurance: '',
      x_responsable: '',
      x_utilidad: '',

      /* decisiones que se toman en su propio apartado, no en la ficha:
         la ficha dice qué es el conjunto; los apartados, qué se hace
         con él. Cada una difiere de un conjunto a otro, y esa es
         justamente la razón de que el documento no se pueda escribir
         en singular. */
      x_diccionario: '',
      x_vocabularios: '',
      x_tablas: [],
      x_base_legal: '',
      x_alcance: '',
      x_emplazamiento: '',
      x_administra: '',
      x_respaldo: '',
      x_plazo: '',
      x_plazo_norma: '',
      x_destino: '',
      x_justificacion: '',
      x_repositorio: '',
      x_licencia: ''
    };
  }

  /* --- Estructura de un conjunto tabular -------------------------------
     Un conjunto puede describirse con más detalle: sus tablas, qué
     representa una fila de cada una, qué la identifica y por qué
     columna se une con otra. Es opcional y casi siempre sobra en los
     conjuntos que no son tabulares.

     El diagrama se calcula aquí abajo a partir de los enlaces, con la
     misma disposición para la pantalla y para el PDF.                 */

  function siguienteIdTabla(doc) {
    var max = (doc.x_pgd && doc.x_pgd.x_ultimo_t) || 0;
    (doc.dmp.dataset || []).forEach(function (c) {
      (c.x_tablas || []).forEach(function (t) {
        var m = /^T(\d+)$/.exec(t.id || '');
        if (m) { max = Math.max(max, parseInt(m[1], 10)); }
      });
    });
    if (doc.x_pgd) { doc.x_pgd.x_ultimo_t = max + 1; }
    return 'T' + (max + 1);
  }

  function tablaNueva(doc, nombre) {
    return {
      id: siguienteIdTabla(doc),
      nombre: nombre || '',
      grano: '',
      clave: '',
      enlace: { con: '', por: '' },
      columnas: []
    };
  }

  function columnaNueva(nombre, tipo) {
    return { n: nombre || '', tipo: tipo || '', d: '' };
  }

  /* Todas las tablas del plan, con el conjunto al que pertenecen. */
  function tablasDelPlan(doc) {
    var r = [];
    (doc.dmp.dataset || []).forEach(function (c) {
      (c.x_tablas || []).forEach(function (t) {
        r.push({ conjunto: c, tabla: t, cod: c.dataset_id.identifier });
      });
    });
    return r;
  }

  var CAJA = { ancho: 156, alto: 56, huecoX: 84, huecoY: 16 };

  /* Parte un texto en líneas cortas sin romper palabras. El número de
     líneas decide la altura de la caja, que ha de ser la misma en la
     pantalla y en el PDF. */
  function partirCorto(txt, max, maxLineas) {
    var lineas = [], ln = '';
    String(txt == null ? '' : txt).split(/\s+/).filter(Boolean).forEach(function (p) {
      /* Una palabra sola más larga que la caja —un nombre técnico con
         guiones bajos— se saldría del dibujo entera. Se trocea. */
      while (p.length > max) {
        if (ln) { lineas.push(ln); ln = ''; }
        lineas.push(p.slice(0, max));
        p = p.slice(max);
      }
      if (!p) { return; }
      var prueba = ln ? ln + ' ' + p : p;
      if (prueba.length > max && ln) { lineas.push(ln); ln = p; } else { ln = prueba; }
    });
    if (ln) { lineas.push(ln); }
    if (lineas.length > maxLineas) {
      lineas = lineas.slice(0, maxLineas);
      lineas[maxLineas - 1] = lineas[maxLineas - 1].slice(0, max - 1) + '…';
    }
    return lineas;
  }

  /* La disposición del diagrama, en puntos y con la y hacia abajo.
     La calcula el modelo y no cada dibujante, para que la pantalla y
     el PDF no puedan discrepar.

     Las tablas que enlazan con otra van a la izquierda y aquella con
     la que enlazan, a la derecha: en la práctica eso coloca sola la
     tabla de sujetos al final, que es donde todo el mundo la busca. */
  function esquema(doc) {
    var lista = tablasDelPlan(doc);
    var porId = Object.create(null);
    lista.forEach(function (e) { porId[e.tabla.id] = e; });

    function salto(id, visto) {
      var e = porId[id];
      if (!e || visto[id]) { return 0; }
      var con = e.tabla.enlace && e.tabla.enlace.con;
      if (!con || !porId[con]) { return 0; }
      visto[id] = true;
      return 1 + salto(con, visto);
    }

    var nivel = Object.create(null), maxNivel = 0;
    lista.forEach(function (e) {
      nivel[e.tabla.id] = salto(e.tabla.id, Object.create(null));
      maxNivel = Math.max(maxNivel, nivel[e.tabla.id]);
    });

    var columnas = [];
    lista.forEach(function (e) {
      var col = maxNivel - nivel[e.tabla.id];
      (columnas[col] = columnas[col] || []).push(e);
    });

    var altoMax = 0;
    columnas.forEach(function (c) {
      if (c) { altoMax = Math.max(altoMax, c.length * CAJA.alto + (c.length - 1) * CAJA.huecoY); }
    });

    var nodos = [], porNodo = Object.create(null);
    columnas.forEach(function (c, i) {
      if (!c) { return; }
      var alto = c.length * CAJA.alto + (c.length - 1) * CAJA.huecoY;
      var y0 = (altoMax - alto) / 2;
      c.forEach(function (e, k) {
        var nomTabla = String(e.tabla.nombre || '').trim() || 'sin nombre';
        var n = {
          id: e.tabla.id,
          cod: e.cod,
          /* Se recorta aquí y no en cada pintor: si lo decidiera cada
             uno, la pantalla y el PDF mostrarían nombres distintos. */
          nombre: partirCorto(nomTabla, 17, 1)[0] || 'sin nombre',
          nombreCompleto: nomTabla,
          grano: e.tabla.grano || '',
          granoLineas: String(e.tabla.grano || '').trim()
            ? partirCorto('una fila = ' + e.tabla.grano, 30, 2)
            : ['sin decir qué es una fila'],
          clave: e.tabla.clave || '',
          columnas: (e.tabla.columnas || []).length,
          x: i * (CAJA.ancho + CAJA.huecoX),
          y: y0 + k * (CAJA.alto + CAJA.huecoY),
          w: CAJA.ancho, h: CAJA.alto
        };
        nodos.push(n);
        porNodo[n.id] = n;
      });
    });

    var aristas = [];
    lista.forEach(function (e) {
      var en = e.tabla.enlace || {};
      var a = porNodo[e.tabla.id], b = porNodo[en.con];
      if (!a || !b || a === b) { return; }
      var alDerecho = b.x > a.x;
      aristas.push({
        de: a.id, a: b.id, texto: en.por || '',
        x1: alDerecho ? a.x + a.w : a.x, y1: a.y + a.h / 2,
        x2: alDerecho ? b.x : b.x + b.w, y2: b.y + b.h / 2
      });
    });

    var ancho = columnas.length ? columnas.length * CAJA.ancho + (columnas.length - 1) * CAJA.huecoX : 0;
    return { nodos: nodos, aristas: aristas, ancho: ancho, alto: altoMax };
  }

  /* --- Los apartados con campos ----------------------------------------
     Cada uno declara sus campos de proyecto y, si procede, sus campos
     de conjunto. Los que tienen campos de conjunto muestran además una
     tabla que pone a todos los conjuntos juntos: es lo que hace visible
     que las decisiones no coinciden, y lo que impide decidir en bloque
     sin darse cuenta.

     Un campo puede llevar `si`, y entonces solo aparece cuando otro
     campo tiene un valor determinado. Se usa para no pedir seis cosas
     sobre muestras biológicas a un proyecto que no maneja ninguna.    */
  var TEMAS = {
    documentacion: {
      pista: 'Este apartado responde a una sola pregunta: si alguien ajeno al proyecto recibiera estos datos, ¿podría interpretarlos? La convención de nombres es del proyecto; el diccionario de variables y los vocabularios, de cada conjunto.',
      proyecto: [
        { k: 'x_nombrado', req: 'recomendado', et: 'Convención de nombres y versiones de fichero', tipo: 'textarea',
          ayuda: 'Cualquier convención declarada es preferible a ninguna. Una habitual es proyecto_conjunto_versión_fecha, con la fecha en formato año-mes-día, que ordena correctamente por orden alfabético.' },
        { k: 'x_esquema', req: 'recomendado', et: 'Esquema de metadatos del depósito', tipo: 'text',
          ayuda: 'Lo impone en gran medida el repositorio. Basta con decir cuál se prevé.' },
        { k: 'x_software_lectura', req: 'recomendado', et: 'Software necesario para leer los datos', tipo: 'textarea',
          ayuda: 'Si para abrir o interpretar un conjunto hace falta un programa concreto —un visor de imagen médica, un paquete estadístico, un guion de lectura—, conviene decir cuál, en qué versión y si se depositará junto a los datos. Si bastan herramientas corrientes, también conviene hacerlo constar.' },
        { k: 'x_ontologias', req: 'recomendado', et: 'Vocabularios propios, si los hay', tipo: 'textarea',
          ayuda: 'Solo cuando una variable no admite ningún catálogo existente y hay que definir uno del proyecto. Lo que se pide entonces es a qué vocabulario común se corresponde y si se publicará para que otros puedan reutilizarlo.' },
        { k: 'x_referencias', req: 'recomendado', et: 'Enlaces con otros conjuntos de datos', tipo: 'textarea',
          ayuda: 'Si estos datos se relacionan con otros —de un proyecto anterior, de un registro externo, de un consorcio—, con cuáles y por qué variable se enlazan. Si no se relacionan con ninguno, conviene decirlo.' }
      ],
      conjunto: [
        { k: 'x_diccionario', req: 'recomendado', et: 'Diccionario de variables', tipo: 'textarea',
          ayuda: 'Dónde reside, quién lo mantiene y desde cuándo existe. No es necesario reproducir su contenido en el plan.' },
        { k: 'x_vocabularios', req: 'recomendado', et: 'Estándares y vocabularios', tipo: 'textarea',
          ayuda: 'Con qué se codifica cada variable clave, y en qué versión. Lo normal es que se herede del sistema de origen: el trabajo no es escoger, es no perderlo y declarar cuál es.' }
      ],
      columnas: [{ k: 'x_diccionario', et: 'Diccionario' }]
    },
    almacenamiento: {
      pista: 'Un proyecto ordinario mantiene datos en tres emplazamientos simultáneos: el sistema de captura, el espacio de trabajo y el entorno de análisis. Declarar solo el primero deja fuera copias que suelen estar peor protegidas.',
      proyecto: [
        { k: 'x_no_usar', req: 'recomendado', et: 'Qué no se usará', tipo: 'textarea',
          ayuda: 'Nube personal, correo electrónico, dispositivos sin cifrar, herramientas en línea no autorizadas y asistentes de inteligencia artificial de uso general. Conviene indicar junto a cada exclusión la alternativa prevista: una restricción sin alternativa no se cumple.' },
        { k: 'x_transferencia', req: 'recomendado', et: 'Cómo viajan los datos cuando salen de su sistema', tipo: 'textarea',
          ayuda: 'Qué canal, quién lo autoriza y con qué protección.' }
      ],
      conjunto: [
        { k: 'x_emplazamiento', req: 'obligatorio', et: 'Dónde reside', tipo: 'text',
          ayuda: 'El nombre del sistema concreto. «Servidores institucionales» no se puede comprobar.' },
        { k: 'x_administra', req: 'recomendado', et: 'Quién lo administra', tipo: 'text' },
        { k: 'x_respaldo', req: 'recomendado', et: 'Copias de seguridad', tipo: 'textarea',
          ayuda: 'Qué sistemas están cubiertos y cuáles no, con qué frecuencia, cuánta retención y si se ha verificado alguna restauración. Conviene confirmarlo con el servicio responsable en lugar de darlo por supuesto.' }
      ],
      columnas: [{ k: 'x_emplazamiento', et: 'Sistema' }, { k: 'x_administra', et: 'Administra' }]
    },
    conservacion: {
      pista: 'Sobre los mismos datos concurren obligaciones de origen distinto, cada una con su propio plazo. Cuando varias normas fijan plazos diferentes rige el más largo: cumplir el más corto no exime del otro.',
      proyecto: [
        { k: 'x_bloqueo', req: 'recomendado', et: 'Bloqueo', tipo: 'textarea',
          ayuda: 'El estado intermedio entre «los estoy usando» y «ya no existen»: conservar impidiendo cualquier tratamiento salvo su puesta a disposición de jueces o administraciones. Cuánto dura, dónde residen y quién puede levantarlo, que no debería ser el equipo investigador.' },
        { k: 'x_borrado', req: 'recomendado', et: 'Borrado seguro', tipo: 'textarea',
          ayuda: 'Quién lo ejecuta, con qué procedimiento y —lo que siempre se olvida— cómo queda acreditado. Sin un acta con fecha, «los datos se destruyeron en 2041» es indemostrable.' }
      ],
      conjunto: [
        { k: 'x_plazo', req: 'obligatorio', et: 'Plazo de conservación', tipo: 'text',
          ayuda: 'Tiene que permitir poner una fecha en un calendario. «El tiempo necesario» no lo permite.' },
        { k: 'x_plazo_norma', req: 'obligatorio', et: 'Quién lo fija', tipo: 'text',
          ayuda: 'La norma o el compromiso concreto. Sin esto el plazo no se puede comprobar ni discutir.' }
      ],
      columnas: [{ k: 'x_plazo', et: 'Plazo' }, { k: 'x_plazo_norma', et: 'Lo fija' }]
    },
    comparticion: {
      pista: 'Tres destinos posibles, que no constituyen una escala de mejor a peor. Un proyecto rara vez tiene un destino único, y suponerlo lleva a aplicar a todos los conjuntos el régimen del más restringido.',
      proyecto: [
        { k: 'x_procedimiento', req: 'recomendado', et: 'Procedimiento de acceso controlado', tipo: 'textarea',
          ayuda: 'Quién autoriza las solicitudes, con qué criterios publicados y bajo qué acuerdo. Y qué pasa cuando el proyecto termine: un procedimiento que depende de una persona caduca con ella.' },
        { k: 'x_gestiones', req: 'recomendado', et: 'Gestiones ya hechas con el repositorio', tipo: 'textarea',
          ayuda: 'Si se ha consultado que admita el volumen, el tipo de dato y el acceso restringido, y qué contestaron. Es la diferencia entre haber elegido un repositorio y haberlo supuesto.' },
        { k: 'x_embargo', req: 'recomendado', et: 'Embargo, si se aplica', tipo: 'textarea',
          ayuda: 'Cuánto dura, desde qué fecha cuenta y qué lo motiva: una publicación en curso o una solicitud de patente. Si no hay embargo, conviene decirlo expresamente en lugar de dejar el punto en blanco.' },
        { k: 'x_disponibilidad', req: 'recomendado', et: 'Declaración de disponibilidad prevista', tipo: 'textarea',
          ayuda: 'El párrafo que pedirá la revista. Dejarlo redactado evita improvisarlo el día del envío, que es cuando aparece la fórmula de «disponible bajo petición al autor».' }
      ],
      conjunto: [
        { k: 'x_destino', req: 'obligatorio', et: 'Destino', tipo: 'select', opciones: 'DESTINO',
          ayuda: 'Se decide conjunto por conjunto. Una decisión en bloque aplica a todos el régimen del conjunto más restringido, y deja sin publicar lo que no lo requería.' },
        { k: 'x_justificacion', si: { k: 'x_destino', no: 'open' }, req: 'obligatorio',
          et: 'Justificación, si no es abierto', tipo: 'textarea',
          ayuda: 'De dónde viene la restricción: el RGPD, el consentimiento o un tercero. «Por motivos de confidencialidad» no identifica ninguno de los tres.' },
        { k: 'x_repositorio', req: 'recomendado', et: 'Repositorio previsto', tipo: 'text',
          ayuda: 'Cuál, y por qué ese. Hay que comprobar antes que admita el volumen, el acceso restringido y el coste.' },
        { k: 'x_licencia', req: 'recomendado', et: 'Licencia', tipo: 'text',
          ayuda: 'En acceso controlado la licencia no es lo que gobierna: gobierna el acuerdo de uso que firma quien solicita.' }
      ],
      columnas: [{ k: 'x_destino', et: 'Destino', opciones: 'DESTINO' }, { k: 'x_repositorio', et: 'Repositorio' }]
    },

    muestras: {
      pista: 'Una muestra no es un dato, pero casi siempre lleva uno pegado. El apartado existe por eso: mientras exista el vínculo entre el tubo y la fila, lo que se decida sobre las muestras condiciona lo que se puede decidir sobre los datos.',
      proyecto: [
        { k: 'x_muestras_hay', req: 'obligatorio', aviso: 'Falta decir si el proyecto maneja muestras biológicas. Responder que no también cierra el apartado.', et: '¿El proyecto maneja muestras biológicas?', tipo: 'select', opciones: 'SI_NO',
          ayuda: 'Sangre, tejido, orina, saliva y cualquier material derivado, tanto recogido de nuevo como cedido por un biobanco o procedente del sobrante de una determinación asistencial. Si no hay ninguna, se declara aquí y el apartado queda resuelto.' },
        { k: 'x_muestras_tipos', si: { k: 'x_muestras_hay', v: 'si' }, req: 'obligatorio',
          et: 'Qué muestras, de cuántos sujetos y en qué momentos', tipo: 'textarea',
          ejemplo: 'Suero y ADN de 300 sujetos, en la visita basal y a los doce meses.',
          ayuda: 'Tipo de material, número aproximado de sujetos y alícuotas, y en qué visitas se obtiene. Es lo que permite dimensionar la conservación y el coste.' },
        { k: 'x_muestras_consentimiento', si: { k: 'x_muestras_hay', v: 'si' }, req: 'obligatorio',
          et: 'Qué ampara su obtención y su uso', tipo: 'textarea',
          ayuda: 'El consentimiento específico del proyecto, un consentimiento previo de biobanco o la exención que corresponda. Importa sobre todo el alcance: si cubre solo este análisis, si cubre usos futuros relacionados y si cubre la cesión a terceros. Un consentimiento que no menciona los usos futuros impide reutilizar las muestras aunque nadie se oponga.' },
        { k: 'x_muestras_vinculo', si: { k: 'x_muestras_hay', v: 'si' }, req: 'obligatorio',
          et: 'Quién custodia el vínculo entre la muestra y el dato', tipo: 'text',
          ayuda: 'Una muestra codificada sigue siendo dato personal mientras alguien pueda volver al sujeto. Aquí se dice quién puede, y conviene que no sea el mismo equipo que analiza.' },
        { k: 'x_muestras_lugar', si: { k: 'x_muestras_hay', v: 'si' }, req: 'recomendado',
          et: 'Dónde se conservan y en qué condiciones', tipo: 'text',
          ejemplo: 'Biobanco del instituto, congeladores a -80 °C con registro de temperatura.',
          ayuda: 'El emplazamiento concreto y quién responde de él. Si es un biobanco registrado, conviene nombrarlo: es lo que da trazabilidad a la custodia.' },
        { k: 'x_muestras_destino', si: { k: 'x_muestras_hay', v: 'si' }, req: 'obligatorio',
          et: 'Destino al terminar el proyecto', tipo: 'textarea',
          ayuda: 'Destrucción con acta, incorporación a una colección o a un biobanco, o cesión. Son las tres únicas salidas, y la que no se decide ahora acaba siendo un congelador que nadie se atreve a vaciar.' }
      ],
      conjunto: [],
      columnas: []
    },

    otros: {
      pista: 'La Comisión pregunta expresamente por los resultados que no son datos. Casi siempre se pueden publicar en abierto sin restricción legal alguna, de modo que son la vía más accesible a la ciencia abierta para un proyecto cuyos datos están restringidos.',
      proyecto: [
        { k: 'x_software', req: 'recomendado', et: 'Software y código de análisis', tipo: 'textarea',
          ejemplo: 'Guiones de depuración y análisis en R, con el fichero de entorno que fija las versiones de los paquetes.',
          ayuda: 'Qué se programa dentro del proyecto y qué hace. Depositarlo es lo que convierte un resultado en reproducible, y no exige liberar ningún dato.' },
        { k: 'x_protocolos', req: 'recomendado', et: 'Protocolos y procedimientos', tipo: 'textarea',
          ayuda: 'Protocolos de recogida, procedimientos normalizados de trabajo, cuestionarios y escalas propias. Se publican con identificador permanente y se citan igual que un artículo.' },
        { k: 'x_materiales', req: 'recomendado', et: 'Materiales y otros resultados físicos', tipo: 'textarea',
          ayuda: 'Modelos, líneas celulares, anticuerpos, reactivos o cualquier material que otro equipo pudiera pedir. Si no hay ninguno, conviene hacerlo constar.' },
        { k: 'x_otros_deposito', req: 'recomendado', et: 'Dónde se depositarán', tipo: 'text',
          ejemplo: 'Repositorio de código con archivo permanente que asigne DOI a cada versión publicada.',
          ayuda: 'Un repositorio de código no basta por sí solo: hace falta que la versión publicada quede archivada con identificador permanente, porque una rama se puede reescribir.' },
        { k: 'x_otros_licencia', req: 'recomendado', et: 'Con qué licencia', tipo: 'text',
          ejemplo: 'MIT para el código, CC BY 4.0 para los protocolos.',
          ayuda: 'El código lleva licencia de software y los documentos licencia de contenido: no es la misma, y usar una sola para todo deja una de las dos cosas sin condiciones de uso claras.' }
      ],
      conjunto: [],
      columnas: []
    },

    legal: {
      pista: 'Lo que habilita el tratamiento no es único para todo el proyecto: un conjunto recogido con consentimiento y otro extraído de la historia clínica se apoyan en bases distintas y admiten usos distintos. Por eso este apartado tiene una parte de proyecto y otra de cada conjunto.',
      proyecto: [
        { k: 'x_comite', req: 'obligatorio', aviso: 'Falta el comité de ética y la referencia de su dictamen, que es lo que permite comprobar que la aprobación existe.', et: 'Comité de ética y referencia del dictamen', tipo: 'text',
          ejemplo: 'Comité de Ética de la Investigación del centro, dictamen favorable de 12/03/2026, referencia 041/2026.',
          ayuda: 'El nombre del comité, la fecha del dictamen y su referencia. Es el dato que permite comprobar que la aprobación existe, y el que se pide en cuanto el proyecto se audita.' },
        { k: 'x_consentimiento', req: 'obligatorio', et: 'Qué cubre el consentimiento y qué no', tipo: 'textarea',
          ayuda: 'Lo decisivo no es que exista, sino su alcance: si cubre la conservación a largo plazo, la compartición con otros equipos y los usos futuros relacionados. Si no los menciona, el plan no puede prometerlos, y ese es el choque que aparece cuando la revista pide los datos.' },
        { k: 'x_eipd', req: 'recomendado', et: 'Evaluación de impacto en protección de datos', tipo: 'select', opciones: 'EIPD',
          ayuda: 'Un tratamiento a gran escala de datos de salud la exige. Cuando no procede, lo que se pide es que conste el motivo, no que se omita el punto.' },
        { k: 'x_cesiones', req: 'recomendado', et: 'Cesiones a terceros y encargados de tratamiento', tipo: 'textarea',
          ayuda: 'Quién más va a tratar estos datos: un laboratorio externo, un centro colaborador, un proveedor de servicios en la nube. Cada uno necesita su contrato, y conviene decir cuál lo cubre. El proveedor que trata datos sin contrato de encargo es el hallazgo más frecuente de una inspección.' },
        { k: 'x_transferencias', req: 'recomendado', et: 'Transferencias fuera del Espacio Económico Europeo', tipo: 'textarea',
          ayuda: 'Si las hay, a qué país y con qué garantía. Conviene revisar dónde están los servidores de las herramientas que ya se usan: muchas transferencias no se deciden, se heredan del programa que alguien instaló.' }
      ],
      conjunto: [
        { k: 'x_base_legal', req: 'obligatorio', et: 'Base que habilita el tratamiento', tipo: 'select', opciones: 'BASE_LEGAL',
          ayuda: 'En datos de salud hacen falta dos habilitaciones a la vez y no una: la del tratamiento y la que levanta la prohibición general sobre las categorías especiales. Un conjunto de origen asistencial no se ampara en el consentimiento del proyecto por el hecho de que el proyecto lo tenga.' },
        { k: 'x_alcance', si: { k: 'x_base_legal', no: 'no-personal' }, req: 'recomendado', et: 'Qué ampara ese permiso para este conjunto', tipo: 'textarea',
          ayuda: 'Hasta dónde llega: el análisis previsto, la conservación posterior, la cesión a terceros, la publicación. Es lo que después tiene que coincidir con el destino declarado en Compartición y publicación; si no coincide, uno de los dos apartados está prometiendo algo que no puede cumplir.' }
      ],
      columnas: [{ k: 'x_base_legal', et: 'Base legal', opciones: 'BASE_LEGAL' }]
    },

    responsabilidades: {
      pista: 'Todo lo decidido en los apartados anteriores cuesta tiempo y dinero de alguien. Aquí se dice de quién. Una tarea asignada a «el equipo investigador» es una tarea de nadie, y eso se descubre cuando no se ha hecho.',
      proyecto: [
        { k: 'x_reparto', req: 'obligatorio', et: 'Reparto de tareas, con nombres', tipo: 'textarea',
          ejemplo: 'Depuración y control de calidad mensual: nombre y apellidos. Extracción y seudonimización: servicio de informática. Depósito final: nombre y apellidos.',
          ayuda: 'Quién hace cada cosa: recoger, depurar, custodiar la clave, depositar, atender las solicitudes de acceso. Con nombres de personas o de servicios concretos.' },
        { k: 'x_coste', req: 'obligatorio', aviso: 'Falta el coste de gestionar los datos. Es elegible dentro de la ayuda si se ha previsto, y no lo es si aparece cuando ya no hay presupuesto.', et: 'Coste estimado y partidas', tipo: 'textarea',
          ejemplo: 'Almacenamiento y respaldo institucional durante cinco años; tasa de depósito del repositorio; dedicación estimada de un mes de persona para depurar y documentar.',
          ayuda: 'Los tres costes que existen de verdad: almacenamiento durante el proyecto, depósito y conservación después, y el tiempo de una persona en documentar. El tercero es el mayor y el que nunca se presupuesta. Basta con órdenes de magnitud.' },
        { k: 'x_cobertura', req: 'recomendado', et: 'Con qué se cubre ese coste', tipo: 'text',
          ayuda: 'Partida del proyecto, servicio incluido de la institución o financiación pendiente. Los costes de gestión de datos son elegibles dentro de la ayuda si se han previsto.' },
        { k: 'x_relevo', req: 'recomendado', et: 'Qué ocurre si alguien deja el proyecto', tipo: 'textarea',
          ayuda: 'En un proyecto de cinco años con personal en formación, alguien se irá. Lo que se pide es que las claves de acceso, los ficheros y la documentación no se vayan con esa persona.' },
        { k: 'x_custodia_larga', req: 'obligatorio', aviso: 'Falta quién custodia los datos cuando el proyecto termine. Tiene que ser una unidad que siga existiendo, no una persona.', et: 'Quién custodia los datos cuando el proyecto termina', tipo: 'text',
          ayuda: 'Una unidad o un servicio que siga existiendo, no una persona. Es la pregunta que decide si el plan sobrevive al proyecto, y la que casi nunca tiene respuesta escrita.' }
      ],
      conjunto: [
        { k: 'x_responsable', req: 'obligatorio', et: 'Persona responsable del conjunto', tipo: 'text',
          ejemplo: 'Nombre y apellidos',
          ayuda: 'Es el mismo campo que figura en la ficha del conjunto: lo que se escriba aquí aparece allí. A quién se pregunta por este conjunto en concreto, que no tiene por qué ser quien firma el plan.' }
      ],
      columnas: [{ k: 'x_responsable', et: 'Responsable' }]
    }
  };

  /* Un campo con `si` solo aparece cuando otro campo tiene el valor que
     pide. Lo usan a la vez el formulario, el estado del índice y el
     volcado a PDF, para que los tres coincidan. */
  function campoVisible(f, obj) {
    if (!f.si) { return true; }
    var v = String((obj && obj[f.si.k]) || '');
    /* `no` es la forma negada: el campo aparece salvo cuando el otro
       tiene ese valor. Hace falta para condiciones como «solo si el
       destino no es abierto», que antes vivían escritas en el
       formulario y por eso no las veía ni el PDF ni la revisión. */
    if (f.si.no !== undefined) { return !!v && v !== f.si.no; }
    return v === f.si.v;
  }

  /* Cuántos campos de un nivel están puestos. Lo usa el detalle para
     decir, con el nivel cerrado, si hay algo dentro. */
  function nivelHecho(c, nivel) {
    var n = NIVELES.filter(function (x) { return x.id === nivel; })[0];
    if (!n) { return { hechos: 0, total: 0 }; }
    /* La estructura no se cuenta por campos rellenos sino por tablas
       que ya dicen qué representa una fila, que es lo único que este
       nivel persigue. */
    if (n.id === 5) {
      var tablas = c.x_tablas || [];
      return {
        hechos: tablas.filter(function (t) { return String(t.grano || '').trim(); }).length,
        total: tablas.length
      };
    }
    var hechos = 0;
    n.campos.forEach(function (k) {
      var v = c[k];
      if (k === 'keyword') { if ((v || []).length) { hechos++; } return; }
      if (k === 'personal_data' || k === 'sensitive_data') {
        if (v && v !== 'unknown') { hechos++; } return;
      }
      if (String(v == null ? '' : v).trim()) { hechos++; }
    });
    return { hechos: hechos, total: n.campos.length };
  }

  /* --- El esquema del documento ---------------------------------------
     El índice no se escribe en el HTML: se genera de aquí, para que
     añadir un apartado sea añadir una fila.

     El orden es el de las decisiones, no el de las letras FAIR: nadie
     se sienta a decidir «cómo hago mis datos interoperables», sino qué
     formato usa y con qué codifica los diagnósticos. La estructura de
     la Comisión Europea se obtiene al exportar, no al editar: así se
     escribe una vez y se vuelca en el formulario que toque.

     Cada grupo lleva un tono, que es lo único que distingue de un
     vistazo en qué parte del documento se está trabajando.           */
  var SECCIONES = [
    { grupo: 'Documento', tono: 'documento', items: [
      { id: 'portada', n: '0', titulo: 'Portada y control del documento' },
      { id: 'resumen', n: '1', titulo: 'Resumen de la gestión de datos' }
    ]},
    { grupo: 'Datos', tono: 'datos', items: [
      { id: 'conjuntos', n: '2', titulo: 'Conjuntos de datos', hijos: true },
      { id: 'muestras', n: '3', titulo: 'Muestras biológicas', tema: 'muestras' },
      { id: 'otros', n: '4', titulo: 'Otros resultados', tema: 'otros' }
    ]},
    { grupo: 'Documentación', tono: 'documentacion', items: [
      { id: 'documentacion', n: '5', titulo: 'Documentación y metadatos', tema: 'documentacion' }
    ]},
    { grupo: 'Marco legal', tono: 'legal', items: [
      { id: 'legal', n: '6', titulo: 'Marco legal y ético', tema: 'legal' }
    ]},
    { grupo: 'Custodia y conservación', tono: 'custodia', items: [
      { id: 'almacenamiento', n: '7', titulo: 'Almacenamiento, seguridad y acceso', tema: 'almacenamiento' },
      { id: 'conservacion', n: '8', titulo: 'Conservación y disposición final', tema: 'conservacion' }
    ]},
    { grupo: 'Difusión', tono: 'difusion', items: [
      { id: 'comparticion', n: '9', titulo: 'Compartición y publicación', tema: 'comparticion' }
    ]},
    { grupo: 'Gestión', tono: 'gestion', items: [
      { id: 'responsabilidades', n: '10', titulo: 'Responsabilidades y recursos', tema: 'responsabilidades' }
    ]},
    { grupo: 'Cierre', tono: 'cierre', items: [
      { id: 'revision', titulo: 'Revisión y exportación' }
    ]}
  ];

  /* --- Comprobaciones -------------------------------------------------
     Solo las que se pueden automatizar: que un campo esté puesto, que
     dos apartados no se contradigan, que no se haya colado una palabra
     que no compromete a nada. Cada aviso dice a qué apartado pertenece,
     para mostrarlo donde se arregla y no en una lista suelta.         */

  var VAGAS = /\b((?:adecuad|apropiad|necesari|periódic|periodic)[oa]s?|(?:pertinent|vigent|correspondient)es?)\b/i;

  function comprobar(doc) {
    var avisos = [];
    var d = doc.dmp;

    if (!d.title.trim()) {
      avisos.push({ grave: true, obligatorio: true, seccion: 'portada', texto: 'El plan no tiene título.' });
    }
    if (!d.contact.name.trim()) {
      avisos.push({ grave: true, obligatorio: true, seccion: 'portada', texto: 'No hay una persona responsable con nombre. Un plan sin nombre no es ejecutable: no hay a quién preguntar.' });
    }
    if (!doc.x_pgd.institucion.trim()) {
      avisos.push({ grave: false, obligatorio: true, seccion: 'portada', texto: 'Falta la institución responsable, que es quien responde de los datos cuando el proyecto termine.' });
    }
    if (!String(d.description || '').trim()) {
      avisos.push({ grave: false, seccion: 'resumen', texto: 'Falta el resumen. Se escribe el último, cuando el resto está decidido.' });
    } else if (VAGAS.test(d.description)) {
      avisos.push({ grave: false, seccion: 'resumen', texto: 'El resumen usa palabras que no se pueden comprobar. Si el párrafo se puede pegar en otro proyecto sin cambiar nada, todavía no describe este.' });
    }
    if (!d.dataset.length) {
      avisos.push({ grave: true, seccion: 'conjuntos', texto: 'No hay ningún conjunto de datos. Es el apartado del que depende todo el resto del documento.' });
    }
    if (d.dataset.length === 1) {
      avisos.push({
        grave: false, seccion: 'conjuntos',
        texto: 'Solo hay un conjunto. Conviene comprobar que de verdad es uno: los datos derivados —la base de análisis, las tablas de resultados— suelen ser conjuntos aparte, y suelen ser los únicos que se pueden compartir.'
      });
    }

    d.dataset.forEach(function (c) {
      var id = (c.dataset_id && c.dataset_id.identifier) || '?';
      if (!c.title.trim()) {
        avisos.push({ grave: true, obligatorio: true, seccion: 'conjuntos', conjunto: id, texto: id + ' no tiene nombre.' });
      }
      if (!c.description.trim()) {
        avisos.push({ grave: true, obligatorio: true, seccion: 'conjuntos', conjunto: id, texto: id + ' no tiene descripción. Sin ella nadie puede juzgar si le sirve.' });
      } else if (VAGAS.test(c.description)) {
        avisos.push({
          grave: false, seccion: 'conjuntos', conjunto: id,
          texto: id + ' usa palabras que no se pueden comprobar («adecuado», «pertinente», «vigente»…). Conviene sustituirlas por lo que hay.'
        });
      }
      if (c.personal_data === 'unknown') {
        avisos.push({
          grave: false, obligatorio: true, seccion: 'conjuntos', conjunto: id,
          texto: id + ': falta decir si contiene datos de personas. Si hay duda, la respuesta es que sí.'
        });
      }
      if (c.sensitive_data === 'unknown') {
        var avisoCategoria = c.personal_data === 'yes'
          ? id + ' contiene datos personales: falta decir si son de categoría especial. En investigación biomédica casi siempre lo son.'
          : id + ': falta decir si contiene datos de categoría especial.';
        avisos.push({
          grave: false, obligatorio: true, seccion: 'conjuntos', conjunto: id,
          texto: avisoCategoria
        });
      }
      if (!String(c.x_identificabilidad || '').trim()) {
        avisos.push({
          grave: false, obligatorio: true, seccion: 'conjuntos', conjunto: id,
          texto: id + ': falta indicar el nivel de identificabilidad.'
        });
      }
      if (c.x_identificabilidad === 'no-personal' && !String(c.x_intrinseca || '').trim()) {
        avisos.push({
          grave: false, seccion: 'conjuntos', conjunto: id,
          texto: id + ' se declara no personal. Conviene decir qué se ha comprobado para que no permita reidentificar: una celda con uno o dos casos, en una cohorte pequeña, señala a una persona igual de bien que una fila con su nombre.'
        });
      }
      /* Las comprobaciones que cruzan apartados son las que de verdad
         valen: cada apartado por separado puede parecer correcto y
         contradecir al de al lado. */
      if (c.x_base_legal === 'consentimiento' && c.x_origen === 'asistencial') {
        avisos.push({
          grave: false, seccion: 'legal', conjunto: id,
          texto: id + ' es de origen asistencial y se ampara en el consentimiento del proyecto. Conviene comprobarlo: un dato recogido antes, para atender al paciente, rara vez queda cubierto por un consentimiento firmado después.'
        });
      }
      /* La columna de unión se teclea a mano, de modo que puede no
         existir en ninguna de las dos tablas que pretende unir. */
      (c.x_tablas || []).forEach(function (t) {
        if (!String(t.grano || '').trim()) {
          avisos.push({
            grave: false, obligatorio: true, seccion: 'conjuntos', conjunto: id,
            texto: id + ': falta indicar qué representa una fila de la tabla «' + (t.nombre || t.id) + '».'
          });
        }
        var por = String((t.enlace && t.enlace.por) || '').trim();
        if (!por || !t.enlace.con) { return; }
        var otra = null;
        d.dataset.forEach(function (o) {
          (o.x_tablas || []).forEach(function (u) { if (u.id === t.enlace.con) { otra = u; } });
        });
        if (!otra) { return; }
        function tiene(tab) {
          return (tab.columnas || []).some(function (col) {
            return String(col.n || '').trim().toLowerCase() === por.toLowerCase();
          });
        }
        if ((t.columnas || []).length && (otra.columnas || []).length && !tiene(t) && !tiene(otra)) {
          avisos.push({
            grave: false, seccion: 'conjuntos', conjunto: id,
            texto: id + ': «' + (t.nombre || t.id) + '» dice unirse con «' + (otra.nombre || otra.id) +
              '» por la columna «' + por + '», que no figura entre las columnas de ninguna de las dos.'
          });
        }
      });

      if (c.personal_data === 'yes' && c.x_identificabilidad === 'no-personal') {
        avisos.push({
          grave: true, seccion: 'conjuntos', conjunto: id,
          texto: id + ' declara que contiene datos de personas y a la vez que no son datos personales. Las dos cosas no pueden ser ciertas: o sigue siendo dato personal y le corresponde un nivel de la escala, o no lo es y entonces no contiene datos de personas.'
        });
      }
      if (c.personal_data === 'yes' && c.x_base_legal === 'no-personal') {
        avisos.push({
          grave: true, seccion: 'legal', conjunto: id,
          texto: id + ' contiene datos personales y ampara su tratamiento en que no lo son. Un tratamiento de datos personales necesita una de las tres vías restantes.'
        });
      }
      if (c.personal_data === 'no' && c.sensitive_data === 'yes') {
        avisos.push({
          grave: true, seccion: 'conjuntos', conjunto: id,
          texto: id + ' declara que no contiene datos personales y que sí son de categoría especial. Las categorías especiales son una clase de dato personal: si no hay dato personal, no hay categoría especial.'
        });
      }
      if (c.personal_data === 'no' && c.x_identificabilidad &&
          c.x_identificabilidad !== 'anonimo' && c.x_identificabilidad !== 'no-personal') {
        avisos.push({
          grave: false, seccion: 'conjuntos', conjunto: id,
          texto: id + ' declara que no contiene datos personales, pero su nivel de identificabilidad dice que sigue habiendo una persona detrás de cada registro. Conviene revisar cuál de las dos respuestas es la buena.'
        });
      }
      var esPersonalOIdentificable =
        (c.personal_data === 'yes' && c.x_identificabilidad !== 'anonimo' && c.x_identificabilidad !== 'no-personal') ||
        (c.x_identificabilidad && c.x_identificabilidad !== 'anonimo' && c.x_identificabilidad !== 'no-personal');
      if (c.x_destino === 'open' && esPersonalOIdentificable) {
        avisos.push({
          grave: true, seccion: 'comparticion', conjunto: id,
          texto: id + ' se declara abierto y a la vez contiene datos personales, identificables o seudonimizados. Un conjunto que sigue siendo dato personal no puede publicarse en abierto: o se anonimiza de verdad, o el destino es acceso controlado.'
        });
      }
    });

    /* Los campos marcados como obligatorios en TEMAS se reclaman
       recorriendo la propia declaración, no repitiéndolos aquí a mano:
       si no, el punto rojo del formulario y lo que pide la revisión
       acaban siendo dos listas distintas, mantenidas por separado. */
    Object.keys(TEMAS).forEach(function (t) {
      var tema = TEMAS[t];
      (tema.proyecto || []).forEach(function (f) {
        if (f.req !== 'obligatorio' || !campoVisible(f, doc.x_pgd)) { return; }
        if (String(doc.x_pgd[f.k] || '').trim()) { return; }
        avisos.push({ grave: false, obligatorio: true, seccion: t,
          texto: f.aviso || ('Falta «' + f.et + '».') });
      });
      (tema.conjunto || []).forEach(function (f) {
        d.dataset.forEach(function (c) {
          if (f.req !== 'obligatorio' || !campoVisible(f, c)) { return; }
          if (String(c[f.k] || '').trim()) { return; }
          var id = (c.dataset_id && c.dataset_id.identifier) || '?';
          var texto = (f.k === 'x_base_legal' && c.personal_data === 'yes')
            ? id + ' contiene datos personales y no declara en qué se ampara su tratamiento. No todos los conjuntos se apoyan en la misma base.'
            : id + ': falta «' + f.et + '».';
          avisos.push({ grave: false, obligatorio: true, seccion: t, conjunto: id,
            texto: texto });
        });
      });
    });

    return avisos;
  }

  /* Estado de una sección, para el punto del índice.
     lleno · parcial · vacio                                          */
  function estadoSeccion(doc, id) {
    var d = doc.dmp;
    function e(hechos, total) {
      if (!hechos) { return 'vacio'; }
      return hechos >= total ? 'lleno' : 'parcial';
    }
    switch (id) {
      case 'portada':
        return e([d.title, doc.x_pgd.institucion, d.contact.name, d.contact.mbox]
          .filter(function (v) { return String(v || '').trim(); }).length, 4);
      case 'resumen':
        return String(d.description || '').trim() ? 'lleno' : 'vacio';
      case 'conjuntos':
        if (!d.dataset.length) { return 'vacio'; }
        return d.dataset.every(function (c) {
          return c.title.trim() && c.description.trim() && c.personal_data !== 'unknown';
        }) ? 'lleno' : 'parcial';
      case 'revision':
        return comprobar(doc).length ? 'parcial' : 'lleno';
      default:
        var tema = TEMAS[id];
        if (!tema) { return 'vacio'; }
        var hechos = 0, total = 0;
        tema.proyecto.forEach(function (f) {
          if (!campoVisible(f, doc.x_pgd)) { return; }
          total++;
          if (String(doc.x_pgd[f.k] || '').trim()) { hechos++; }
        });
        d.dataset.forEach(function (c) {
          tema.conjunto.forEach(function (f) {
            if (!campoVisible(f, c)) { return; }
            total++;
            if (String(c[f.k] || '').trim()) { hechos++; }
          });
        });
        return e(hechos, total);
    }
  }

  /* --- Serialización -------------------------------------------------- */

  function aJSON(doc) {
    doc.dmp.modified = hoy();
    return JSON.stringify(doc, null, 2);
  }

  var CLAVES_PROHIBIDAS = { __proto__: true, constructor: true, prototype: true };

  function esObjetoPlano(v) {
    return typeof v === 'object' && v !== null && !Array.isArray(v);
  }

  function cadenaSegura(v, defecto) {
    if (typeof v === 'string') { return v; }
    if (v === null || v === undefined) { return defecto === undefined ? '' : defecto; }
    return String(v);
  }

  function normalizarProyecto(lista) {
    var plantilla = documentoNuevo().dmp.project[0];
    if (!Array.isArray(lista) || !lista.length) { return [plantilla]; }
    return lista.map(function (p) {
      var res = {
        title: '', description: '', start: '', end: '',
        funding: [{ name: '', grant_id: { type: 'other', identifier: '' }, funding_status: '' }]
      };
      if (!esObjetoPlano(p)) { return res; }
      res.title = cadenaSegura(p.title);
      res.description = cadenaSegura(p.description);
      res.start = cadenaSegura(p.start);
      res.end = cadenaSegura(p.end);
      if (Array.isArray(p.funding) && p.funding.length) {
        res.funding = p.funding.map(function (fu) {
          var f = { name: '', grant_id: { type: 'other', identifier: '' }, funding_status: '' };
          if (!esObjetoPlano(fu)) { return f; }
          f.name = cadenaSegura(fu.name);
          f.funding_status = cadenaSegura(fu.funding_status);
          if (esObjetoPlano(fu.grant_id)) {
            f.grant_id.type = cadenaSegura(fu.grant_id.type, 'other');
            f.grant_id.identifier = cadenaSegura(fu.grant_id.identifier);
          }
          return f;
        });
      }
      return res;
    });
  }

  function normalizarTablas(lista, doc) {
    if (!Array.isArray(lista)) { return []; }
    return lista.filter(esObjetoPlano).map(function (t) {
      var id = typeof t.id === 'string' && t.id.trim() ? t.id.trim() : siguienteIdTabla(doc);
      var en = esObjetoPlano(t.enlace) ? t.enlace : {};
      var cols = Array.isArray(t.columnas) ? t.columnas.filter(esObjetoPlano).map(function (col) {
        return { n: cadenaSegura(col.n), tipo: cadenaSegura(col.tipo), d: cadenaSegura(col.d) };
      }) : [];
      return {
        id: id,
        nombre: cadenaSegura(t.nombre),
        grano: cadenaSegura(t.grano),
        clave: cadenaSegura(t.clave),
        enlace: { con: cadenaSegura(en.con), por: cadenaSegura(en.por) },
        columnas: cols
      };
    });
  }

  function normalizarConjunto(origen, doc) {
    var defecto = {
      dataset_id: { type: 'other', identifier: '' },
      title: '',
      description: '',
      personal_data: 'unknown',
      sensitive_data: 'unknown',
      keyword: [],
      x_origen: '',
      x_sistema: '',
      x_formato: '',
      x_volumen: '',
      x_identificabilidad: '',
      x_intrinseca: '',
      x_seudonimizacion: '',
      data_quality_assurance: '',
      x_responsable: '',
      x_utilidad: '',
      x_diccionario: '',
      x_vocabularios: '',
      x_tablas: [],
      x_base_legal: '',
      x_alcance: '',
      x_emplazamiento: '',
      x_administra: '',
      x_respaldo: '',
      x_plazo: '',
      x_plazo_norma: '',
      x_destino: '',
      x_justificacion: '',
      x_repositorio: '',
      x_licencia: ''
    };
    if (!esObjetoPlano(origen)) {
      defecto.dataset_id.identifier = siguienteId(doc);
      return defecto;
    }
    Object.keys(origen).forEach(function (k) {
      if (CLAVES_PROHIBIDAS[k] || !Object.prototype.hasOwnProperty.call(origen, k)) { return; }
      var v = origen[k];
      if (v === null || v === undefined) { return; }
      if (k === 'dataset_id') {
        if (esObjetoPlano(v)) {
          defecto.dataset_id.type = cadenaSegura(v.type, 'other');
          defecto.dataset_id.identifier = cadenaSegura(v.identifier);
        }
      } else if (k === 'keyword') {
        if (Array.isArray(v)) {
          defecto.keyword = v.map(function (s) { return cadenaSegura(s).trim(); }).filter(Boolean);
        }
      } else if (k === 'x_tablas') {
        defecto.x_tablas = normalizarTablas(v, doc);
      } else if (Object.prototype.hasOwnProperty.call(defecto, k)) {
        defecto[k] = cadenaSegura(v);
      } else {
        defecto[k] = v;
      }
    });
    if (!defecto.dataset_id.identifier.trim()) {
      defecto.dataset_id.identifier = siguienteId(doc);
    }
    if (['yes', 'no', 'unknown'].indexOf(defecto.personal_data) < 0) { defecto.personal_data = 'unknown'; }
    if (['yes', 'no', 'unknown'].indexOf(defecto.sensitive_data) < 0) { defecto.sensitive_data = 'unknown'; }
    return defecto;
  }

  /* Tolerante a propósito: acepta un documento de esta aplicación o un
     RDA pelado, y rellena lo que falte con los valores por defecto. */
  function desdeJSON(txt) {
    var leido = JSON.parse(txt);
    var base = documentoNuevo();
    if (!esObjetoPlano(leido) || !esObjetoPlano(leido.dmp)) {
      throw new Error('El fichero no contiene un plan de gestión de datos.');
    }
    if (leido.dmp.title !== undefined && leido.dmp.title !== null && typeof leido.dmp.title !== 'string') {
      throw new Error('El fichero no tiene un formato de plan válido: el título debe ser texto.');
    }
    if (leido.x_pgd !== undefined && leido.x_pgd !== null && !esObjetoPlano(leido.x_pgd)) {
      throw new Error('El fichero no tiene un formato de plan válido.');
    }
    if (leido.dmp.contact !== undefined && leido.dmp.contact !== null && !esObjetoPlano(leido.dmp.contact)) {
      throw new Error('El fichero no tiene un formato de plan válido.');
    }

    function funde(destino, origen) {
      if (!esObjetoPlano(origen)) { return; }
      Object.keys(origen).forEach(function (k) {
        if (CLAVES_PROHIBIDAS[k] || !Object.prototype.hasOwnProperty.call(origen, k)) { return; }
        var v = origen[k];
        if (v === null || v === undefined) { return; }
        if (Array.isArray(v)) { destino[k] = v; }
        else if (esObjetoPlano(v) && esObjetoPlano(destino[k])) {
          funde(destino[k], v);
        } else if (!esObjetoPlano(destino[k])) {
          destino[k] = v;
        }
      });
    }
    funde(base, leido);

    /* En documentos sellados por versiones anteriores conservamos las
       claves exactas de dataset/project si ya están íntegras para no
       invalidar su huella, validando aun así que los campos existen. */
    var sellado = !!(base.x_pgd && base.x_pgd.sello);
    if (!Array.isArray(base.dmp.dataset)) { base.dmp.dataset = []; }
    if (!Array.isArray(base.x_pgd.x_claves_locales)) { base.x_pgd.x_claves_locales = []; }

    var datasetsCompletos = sellado && base.dmp.dataset.every(function (c) {
      return esObjetoPlano(c) && esObjetoPlano(c.dataset_id) &&
        typeof c.dataset_id.identifier === 'string' &&
        typeof c.title === 'string' && typeof c.description === 'string';
    });
    var proyectoCompleto = sellado && Array.isArray(base.dmp.project) && base.dmp.project.length &&
      esObjetoPlano(base.dmp.project[0]) && Array.isArray(base.dmp.project[0].funding) &&
      base.dmp.project[0].funding.length && esObjetoPlano(base.dmp.project[0].funding[0]);

    if (!proyectoCompleto) {
      base.dmp.project = normalizarProyecto(base.dmp.project);
    }

    if (!datasetsCompletos) {
      var maxCD0 = Number(base.x_pgd.x_ultimo_cd) || 0;
      var maxT0 = Number(base.x_pgd.x_ultimo_t) || 0;
      base.dmp.dataset.forEach(function (c) {
        if (!esObjetoPlano(c)) { return; }
        var mc = /^CD(\d+)$/.exec((esObjetoPlano(c.dataset_id) && c.dataset_id.identifier) || '');
        if (mc) { maxCD0 = Math.max(maxCD0, parseInt(mc[1], 10)); }
        if (Array.isArray(c.x_tablas)) {
          c.x_tablas.forEach(function (t) {
            var mt = /^T(\d+)$/.exec((esObjetoPlano(t) && t.id) || '');
            if (mt) { maxT0 = Math.max(maxT0, parseInt(mt[1], 10)); }
          });
        }
      });
      base.x_pgd.x_ultimo_cd = maxCD0;
      base.x_pgd.x_ultimo_t = maxT0;
      base.dmp.dataset = base.dmp.dataset.map(function (c) {
        return normalizarConjunto(c, base);
      });
    }

    if (!sellado) {
      var maxT = Number(base.x_pgd.x_ultimo_t) || 0;
      base.dmp.dataset.forEach(function (c) {
        (c.x_tablas || []).forEach(function (t) {
          var mt = /^T(\d+)$/.exec(t.id || '');
          if (mt) { maxT = Math.max(maxT, parseInt(mt[1], 10)); }
        });
      });
      base.x_pgd.x_ultimo_t = maxT;
    }

    base.dmp.title = cadenaSegura(base.dmp.title);
    base.dmp.description = cadenaSegura(base.dmp.description);
    base.dmp.contact.name = cadenaSegura(base.dmp.contact.name);
    base.dmp.contact.mbox = cadenaSegura(base.dmp.contact.mbox);
    if (!esObjetoPlano(base.dmp.contact.contact_id)) {
      base.dmp.contact.contact_id = { type: 'orcid', identifier: '' };
    } else {
      base.dmp.contact.contact_id.identifier = cadenaSegura(base.dmp.contact.contact_id.identifier);
    }
    if (!esObjetoPlano(base.dmp.dmp_id)) {
      base.dmp.dmp_id = { type: 'other', identifier: '' };
    } else {
      base.dmp.dmp_id.identifier = cadenaSegura(base.dmp.dmp_id.identifier);
    }
    base.x_pgd.institucion = cadenaSegura(base.x_pgd.institucion);
    return base;
  }

  /* --- Versiones -------------------------------------------------------
     Dos números: el primero para los cambios que obligan a avisar a
     alguien, el segundo para los que no.                             */

  function subirVersion(v, mayor) {
    var p = String(v || '1.0').split('.');
    var a = parseInt(p[0], 10);
    var b = parseInt(p[1], 10);
    if (isNaN(a) || a < 0) { a = 1; }
    if (isNaN(b) || b < 0) { b = 0; }
    return mayor ? (a + 1) + '.0' : a + '.' + (b + 1);
  }

  function partesVersion(v) {
    var p = String(v || '0.0').split('.');
    return [parseInt(p[0], 10) || 0, parseInt(p[1], 10) || 0];
  }

  /* -1 si a es anterior, 0 si iguales, 1 si a es posterior */
  function compararVersion(a, b) {
    var x = partesVersion(a), y = partesVersion(b);
    if (x[0] !== y[0]) { return x[0] < y[0] ? -1 : 1; }
    if (x[1] !== y[1]) { return x[1] < y[1] ? -1 : 1; }
    return 0;
  }

  function versionValida(v) {
    return /^\d+\.\d+$/.test(String(v || '').trim());
  }

  function fechaValida(fecha) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(fecha || ''))) { return false; }
    var partes = fecha.split('-').map(Number);
    var valor = new Date(Date.UTC(partes[0], partes[1] - 1, partes[2]));
    return valor.getUTCFullYear() === partes[0] &&
      valor.getUTCMonth() === partes[1] - 1 &&
      valor.getUTCDate() === partes[2];
  }

  /* Una huella del contenido, para detectar que el JSON incrustado en
     un PDF cerrado se ha modificado por fuera.

     Conviene ser claro sobre su alcance: esto detecta manipulaciones
     accidentales y descuidos, no a alguien decidido a falsificar un
     documento. Para eso haría falta firma criptográfica, que a su vez
     necesita una autoridad que custodie las claves. Si el sello no
     cuadra, la aplicación avisa; no impide nada. */
  function huella(txt) {
    var h1 = 0x811c9dc5, h2 = 0x01000193;
    for (var i = 0; i < txt.length; i++) {
      var c = txt.charCodeAt(i);
      h1 = ((h1 ^ c) >>> 0) * 16777619 >>> 0;
      h2 = ((h2 + c * (i + 1)) >>> 0) * 2654435761 >>> 0;
    }
    return ('00000000' + h1.toString(16)).slice(-8) +
           ('00000000' + h2.toString(16)).slice(-8);
  }

  function contenidoParaSello(doc) {
    var copia = JSON.parse(JSON.stringify(doc));
    delete copia.x_pgd.sello;
    delete copia.x_pgd.x_claves_locales;
    copia.dmp.modified = '';
    return JSON.stringify(copia);
  }

  function sellar(doc) {
    doc.x_pgd.estado = 'cerrada';
    doc.x_pgd.minima = doc.x_pgd.version;
    if (!doc.x_pgd.maxima || compararVersion(doc.x_pgd.version, doc.x_pgd.maxima) > 0) {
      doc.x_pgd.maxima = doc.x_pgd.version;
    }
    /* Se guarda también la fecha de la entrega, para que una versión
       posterior no pueda fecharse antes que ella. */
    doc.x_pgd.fecha_minima = doc.x_pgd.fecha_version;
    doc.x_pgd.sello = huella(contenidoParaSello(doc));
    return doc;
  }

  function selloCorrecto(doc) {
    if (!doc.x_pgd.sello) {
      return doc.x_pgd.estado === 'cerrada' ? false : null;
    }
    return doc.x_pgd.sello === huella(contenidoParaSello(doc));
  }

  /* ¿Se puede exportar tal como está? Si la versión que hay es una que
     ya se cerró, hay que subirla antes: si no, circularían dos PDF
     distintos con el mismo número. */
  function puedeExportar(doc, cerrar) {
    var x = doc.x_pgd;
    if (!versionValida(x.version)) {
      return { ok: false, motivo: 'La versión debe tener la forma «1.0»: dos números separados por un punto.' };
    }
    if (x.maxima && compararVersion(x.version, x.maxima) < 0) {
      return { ok: false, motivo: 'La versión no puede ser inferior a la última ya exportada (' + x.maxima + ').' };
    }
    if (x.minima && compararVersion(x.version, x.minima) <= 0) {
      return { ok: false,
        motivo: 'La versión ' + x.minima + ' ya se cerró. Para exportar hay que subir el número: ' +
                'si no, circularían dos documentos distintos con la misma versión.' };
    }
    /* Un número que salta, o una fecha anterior a la de la entrega
       previa, dejan de servir para saber cuál de dos documentos es
       posterior. La aplicación no los produce; un JSON traído de fuera
       sí puede traerlos. */
    if (x.minima && x.version !== subirVersion(x.minima, false)
                 && x.version !== subirVersion(x.minima, true)) {
      return { ok: false,
        motivo: 'Desde la versión ' + x.minima + ' solo se puede pasar a la ' +
                subirVersion(x.minima, false) + ' o a la ' + subirVersion(x.minima, true) +
                ': la numeración de un plan ya entregado no se salta números.' };
    }
    if (!fechaValida(x.fecha_version)) {
      return { ok: false, motivo: 'La fecha de la versión debe ser una fecha válida en formato AAAA-MM-DD.' };
    }
    if (x.fecha_minima && !fechaValida(x.fecha_minima)) {
      return { ok: false, motivo: 'La fecha de la última versión cerrada no es válida.' };
    }
    if (x.fecha_minima && x.fecha_version < x.fecha_minima) {
      return { ok: false,
        motivo: 'La fecha no puede ser anterior a la de la versión ' + x.minima +
                ', que se cerró el ' + x.fecha_minima + '.' };
    }
    if (x.fecha_version && x.fecha_version > hoy()) {
      return { ok: false, motivo: 'La fecha de la versión no puede estar en el futuro.' };
    }
    var faltan = comprobar(doc).filter(function (a) { return a.grave || a.obligatorio; });
    if (faltan.length) {
      return { ok: false, faltan: faltan,
        motivo: 'No se puede exportar el PDF: ' +
                (faltan.length === 1 ? 'queda 1 requisito obligatorio' : 'quedan ' + faltan.length + ' requisitos obligatorios') +
                ' sin resolver. Están enumerados en Revisión.' };
    }
    return { ok: true };
  }

  global.Modelo = {
    documentoNuevo: documentoNuevo,
    conjuntoNuevo: conjuntoNuevo,
    siguienteId: siguienteId,
    comprobar: comprobar,
    estadoSeccion: estadoSeccion,
    nivelHecho: nivelHecho,
    campoVisible: campoVisible,
    tablaNueva: tablaNueva,
    columnaNueva: columnaNueva,
    tablasDelPlan: tablasDelPlan,
    esquema: esquema,
    aJSON: aJSON,
    desdeJSON: desdeJSON,
    subirVersion: subirVersion,
    compararVersion: compararVersion,
    versionValida: versionValida,
    fechaValida: fechaValida,
    puedeExportar: puedeExportar,
    sellar: sellar,
    selloCorrecto: selloCorrecto,
    hoy: hoy,
    SECCIONES: SECCIONES,
    TEMAS: TEMAS,
    NIVELES: NIVELES,
    TRES: TRES,
    ORIGEN: ORIGEN,
    IDENTIFICABILIDAD: IDENTIFICABILIDAD,
    DESTINO: DESTINO,
    SI_NO: SI_NO,
    TIPOS: TIPOS,
    BASE_LEGAL: BASE_LEGAL,
    EIPD: EIPD,
    ESTADO_FINANCIACION: ESTADO_FINANCIACION
  };
})(window);
