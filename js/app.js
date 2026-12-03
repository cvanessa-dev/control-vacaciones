// Control de vacaciones - lógica de la página
// Todo el cálculo de saldos lo hace la base de datos (vista saldos_vacaciones).
// Aprobar o rechazar solicitudes también lo hace la base de datos (funciones aprobar_solicitud y rechazar_solicitud).
// Esta página solo consulta, envía solicitudes y muestra los datos.

// Control de vacaciones - lógica de la página
// Todo el cálculo de saldos lo hace la base de datos (vista saldos_vacaciones).
// Aprobar o rechazar solicitudes también lo hace la base de datos (funciones aprobar_solicitud y rechazar_solicitud).
// Esta página solo consulta, envía solicitudes y muestra los datos.

(function () {
  'use strict';

  const cfg = window.APP_CONFIG || {};
  const $ = (id) => document.getElementById(id);

  // Diccionarios de constantes
  const TIPOS = {
    acumulacion: 'Acumulación',
    disfrute: 'Disfrute',
    anticipo: 'Anticipo',
    proporcional: 'Proporcional',
    ajuste: 'Ajuste'
  };

  const ROLES = {
    administrador: 'Administrador',
    gerente_rrhh: 'Gerente de RRHH',
    gerente_operaciones: 'Gerente de Operaciones',
    rrhh: 'RRHH',
    colaborador: 'Colaborador'
  };

  const ESTADOS = {
    activo: 'Activo',
    suspendido: 'Suspendido',
    renuncio: 'Renunció',
    despedido: 'Despedido'
  };

  const ESTADOS_SOLICITUD = {
    pendiente: 'Pendiente',
    aprobada: 'Aprobada',
    rechazada: 'Rechazada'
  };

  // Roles que pueden VER y REGISTRAR empleados
  const ROLES_STAFF = ['administrador', 'gerente_rrhh', 'rrhh'];

  // Variables globales
  let db = null;
  let perfil = null;
  let saldos = [];
  let empleados = [];
  let empleadoActualId = null;
  let misSolicitudes = [];
  let editandoId = null;
  let feriados = {}; // ejemplo: { '2026-12-25': 1 }

  // ============ FUNCIONES DE CÁLCULO ============

  /**
   * Calcula los días de vacaciones según antigüedad
   * 1 año: 10 días
   * 2 años: 12 días
   * 3 años: 15 días
   * 4+ años: 20 días
   */
  function diasPorAntiguedad(aniosCompletos) {
    const reglas = [
      { anios: 1, dias: 10 },
      { anios: 2, dias: 12 },
      { anios: 3, dias: 15 },
      { anios: 4, dias: 20 }
    ];

    if (aniosCompletos >= 4) return 20;
    const regla = reglas.find(r => r.anios === aniosCompletos);
    return regla ? regla.dias : 0;
  }

  /**
   * Calcula los días proporcionales para empleados que aún no cumplen 1 año
   */
  function diasProporcionales(fechaIngreso, fechaCorte) {
    const aniosCompletos = calcularAniosCompletos(fechaIngreso, fechaCorte);
    const diasAnio = diasPorAntiguedad(aniosCompletos + 1);
    const mesesTrabajados = calcularMesesTrabajados(fechaIngreso, fechaCorte);
    return Math.round((mesesTrabajados / 12) * diasAnio * 100) / 100;
  }

  /**
   * Calcula cuántos años completos ha trabajado un empleado
   */
  function calcularAniosCompletos(fechaIngreso, fechaCorte) {
    const ingreso = new Date(fechaIngreso);
    const corte = new Date(fechaCorte);
    let anios = corte.getFullYear() - ingreso.getFullYear();

    if (
      corte.getMonth() < ingreso.getMonth() ||
      (corte.getMonth() === ingreso.getMonth() && corte.getDate() < ingreso.getDate())
    ) {
      anios--;
    }
    return anios;
  }

  /**
   * Calcula cuántos meses completos ha trabajado un empleado
   */
  function calcularMesesTrabajados(fechaIngreso, fechaCorte) {
    const ingreso = new Date(fechaIngreso);
    const corte = new Date(fechaCorte);
    let meses = (corte.getFullYear() - ingreso.getFullYear()) * 12;
    meses += corte.getMonth() - ingreso.getMonth();

    if (corte.getDate() < ingreso.getDate()) {
      meses--;
    }
    return Math.max(meses, 0);
  }

  /**
   * Cuenta días hábiles (L-V) entre dos fechas (sin contar feriados)
   */
  function aISO(d) {
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${m}-${dd}`;
}

function diasHabiles(inicio, fin) {
  if (!inicio || !fin || fin < inicio) return 0;

  const actual = new Date(inicio + 'T00:00:00');
  const limite = new Date(fin + 'T00:00:00');
  let total = 0;
  let iteraciones = 0;

  while (actual <= limite && iteraciones < 400) {
    const dia = actual.getDay();
    if (dia !== 0 && dia !== 6) {
      // día hábil: cuenta 1, menos la fracción si es feriado
      total += 1 - (feriados[aISO(actual)] || 0);
    }
    actual.setDate(actual.getDate() + 1);
    iteraciones++;
  }
  return total;
 }

  // ============ FUNCIONES DE UTILIDADES ============

  /**
   * Escapa caracteres HTML especiales para evitar XSS
   */
  function esc(valor) {
    return String(valor == null ? '' : valor)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /**
   * Formatea números según configuración regional (es-HN)
   */
  function num(valor) {
    return Number(valor).toLocaleString('es-HN', {
      minimumFractionDigits: 0,
      maximumFractionDigits: 2
    });
  }

  /**
   * Convierte fecha YYYY-MM-DD a DD/MM/YYYY
   */
  function fecha(valor) {
    if (!valor) return '-';
    const partes = String(valor).split('-');
    return partes.length === 3 ? `${partes[2]}/${partes[1]}/${partes[0]}` : valor;
  }

  /**
   * Suma valores de un campo en una lista de objetos
   */
  function suma(lista, campo) {
    return lista.reduce((total, item) => total + Number(item[campo] || 0), 0);
  }

  /**
   * Obtén el empleado de un objeto de saldo (maneja nesting)
   */
  function obtenerEmpleado(saldo) {
    if (!saldo) return null;
    return Array.isArray(saldo.empleados) ? saldo.empleados[0] : saldo.empleados;
  }

  /**
   * Verifica si el usuario es staff (Admin, Gerente RRHH, RRHH)
   */
  function esStaff() {
    return perfil && ROLES_STAFF.includes(perfil.rol);
  }

  /**
   * Verifica si el usuario es Gerente de Operaciones
   */
  function esGerenteOperaciones() {
    return perfil && perfil.rol === 'gerente_operaciones';
  }

  /**
   * Verifica si el usuario puede resolver solicitudes
   */
  function puedeResolver() {
    return esStaff() || esGerenteOperaciones();
  }

  // ============ FUNCIONES DE PANTALLAS ============

  function mostrarLogin(mensaje) {
    $('app-view').hidden = true;
    $('login-view').hidden = false;
    mostrarError(mensaje || '');
  }

  function mostrarApp() {
    $('login-view').hidden = true;
    $('app-view').hidden = false;
  }

  function mostrarError(mensaje) {
    const caja = $('login-error');
    caja.textContent = mensaje;
    caja.hidden = !mensaje;
  }

  let temporizadorSol = null;
  let temporizadorEmp = null;

  function mensajeSolicitud(texto, esError) {
    const caja = $('sol-msg');
    caja.textContent = texto || '';
    caja.className = 'msg' + (esError ? ' error' : '');
    caja.hidden = !texto;

    clearTimeout(temporizadorSol);
    if (texto) {
      temporizadorSol = setTimeout(() => mensajeSolicitud(''), 6000);
    }
  }

  function mensajeEmpleado(texto, esError) {
    const caja = $('emp-msg');
    caja.textContent = texto || '';
    caja.className = 'msg' + (esError ? ' error' : '');
    caja.hidden = !texto;

    clearTimeout(temporizadorSol);
    if (texto) {
      temporizadorSol = setTimeout(() => mensajeSolicitud(''), 6000);
    }
  }

  function limpiarPantalla() {
    mensajeSolicitud('');
    mensajeEmpleado('');

    if ($('form-empleado')) $('form-empleado').reset();
    if ($('panel-nuevo-empleado')) $('panel-nuevo-empleado').hidden = true;

    if ($('panel-dashboard')) $('panel-dashboard').hidden = true;
    if ($('btn-dashboard')) $('btn-dashboard').textContent = 'Ver dashboard';

    ampliarTabla(false);

    $('tarjetas').innerHTML = '';
    $('aviso-saldo').hidden = true;
    $('titulo-empleado').textContent = '';
    $('subtitulo-empleado').textContent = '';
    ['tabla-resumen', 'tabla-solicitudes', 'tabla-pendientes', 'tabla-periodos', 'tabla-movimientos']
      .forEach(function (id) {
        $(id).querySelector('tbody').innerHTML = '';
      });
  }

  // ============ INICIALIZACIÓN ============

  function iniciar() {
    const botonLogin = $('login-form').querySelector('button[type="submit"]');

    // Validar que Supabase esté cargado
    if (!window.supabase) {
      mostrarError('No se pudo cargar la librería de Supabase. Revisa tu conexión a internet.');
      botonLogin.disabled = true;
      return;
    }

    // Validar que las claves estén configuradas
    if (!cfg.SUPABASE_URL || !cfg.SUPABASE_KEY || String(cfg.SUPABASE_KEY).indexOf('PEGA_AQUI') === 0) {
      mostrarError('Falta pegar la llave publishable de Supabase en js/config.js');
      botonLogin.disabled = true;
      return;
    }

    db = window.supabase.createClient(cfg.SUPABASE_URL, cfg.SUPABASE_KEY);

    // Evento: mostrar/ocultar contraseña
    $('btn-ver-pass').addEventListener('click', function () {
      const campo = $('password');
      campo.type = campo.type === 'password' ? 'text' : 'password';
    });

    // Recordar usuario
    const guardado = localStorage.getItem('usuario_recordado');
    if (guardado) {
      $('email').value = guardado;
      $('recordar').checked = true;
    }

    // Eventos del login
    $('login-form').addEventListener('submit', alEnviarLogin);
    $('btn-salir').addEventListener('click', alSalir);
    $('btn-volver').addEventListener('click', () => mostrarEmpleado(perfil.empleado_id));

    // Eventos de solicitud de vacaciones
    $('sol-inicio').addEventListener('change', recalcularDias);
    $('sol-fin').addEventListener('change', recalcularDias);
    $('form-solicitud').addEventListener('submit', guardarSolicitud);
    $('sol-cancelar').addEventListener('click', salirDeEdicion);
    $('tabla-solicitudes').querySelector('tbody').addEventListener('click', alClicMisSolicitudes);
    $('tabla-pendientes').querySelector('tbody').addEventListener('click', alClicPendientes);

    // Eventos de filtros
    if ($('filtro-estado')) {
      $('filtro-estado').addEventListener('change', () => dibujarResumen());
    }
    if ($('filtro-departamento')) {
      $('filtro-departamento').addEventListener('change', () => dibujarResumen());
    }

    if ($('buscar-empleado')) {
    $('buscar-empleado').addEventListener('input', () => dibujarResumen());
    }

    // Eventos de empleado (solo staff)
    if ($('btn-nuevo-empleado')) {
      $('btn-nuevo-empleado').addEventListener('click', function () {
        const panel = $('panel-nuevo-empleado');
        panel.hidden = !panel.hidden;
        if (!panel.hidden) {
          panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
        }
      });
    }
    if ($('form-empleado')) {
      $('form-empleado').addEventListener('submit', guardarEmpleado);
    }
    if ($('emp-cancelar')) {
      $('emp-cancelar').addEventListener('click', function () {
        $('form-empleado').reset();
        mensajeEmpleado('');
        $('panel-nuevo-empleado').hidden = true;
      });
    }

    if ($('btn-ampliar')) {
  $('btn-ampliar').addEventListener('click', () => ampliarTabla(true));
 }
 if ($('btn-cerrar-modal')) {
  $('btn-cerrar-modal').addEventListener('click', () => ampliarTabla(false));
 }
 document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') ampliarTabla(false);
  }); 
  
  if ($('btn-dashboard')) {
  $('btn-dashboard').addEventListener('click', alternarDashboard);
 }
if ($('filtro-dash-estado')) {
  $('filtro-dash-estado').addEventListener('change', dibujarDashboard);
 }
 if ($('btn-exportar')) {
  $('btn-exportar').addEventListener('click', exportarExcel);
}

    // Verificar sesión actual
    db.auth.getSession().then((respuesta) => {
      if (respuesta.data.session) {
        entrar();
      } else {
        mostrarLogin();
      }
    });
  }

  // ============ AUTENTICACIÓN ============

  async function alEnviarLogin(evento) {
    evento.preventDefault();
    mostrarError('');
    const boton = evento.target.querySelector('button[type="submit"]');
    boton.disabled = true;

    const correo = $('email').value.trim();
    const respuesta = await db.auth.signInWithPassword({
      email: correo,
      password: $('password').value
    });

    boton.disabled = false;
    if (respuesta.error) {
      mostrarError('Correo o contraseña incorrectos.');
      return;
    }

    // Guardar o eliminar usuario recordado
    if ($('recordar').checked) {
      localStorage.setItem('usuario_recordado', correo);
    } else {
      localStorage.removeItem('usuario_recordado');
    }

    $('password').value = '';
    entrar();
  }

  async function alSalir() {
    await db.auth.signOut();
    perfil = null;
    saldos = [];
    empleados = [];
    misSolicitudes = [];
    empleadoActualId = null;
    salirDeEdicion();
    limpiarPantalla();
    mostrarLogin();
  }

  // ============ CARGA DE DATOS ============

  async function entrar() {
    const usuario = (await db.auth.getUser()).data.user;
    if (!usuario) {
      mostrarLogin();
      return;
    }
    limpiarPantalla();

    const respuesta = await db
      .from('perfiles')
      .select('rol, empleado_id, empleados(codigo, nombre, departamento)')
      .eq('usuario_id', usuario.id)
      .maybeSingle();

    if (respuesta.error || !respuesta.data) {
      await db.auth.signOut();
      mostrarLogin('Tu usuario no tiene un perfil asignado. Pide al administrador que lo configure.');
      return;
    }

    perfil = respuesta.data;
    const emp = Array.isArray(perfil.empleados) ? perfil.empleados[0] : perfil.empleados;

    // Mostrar datos del usuario
    $('user-nombre').textContent = emp ? emp.nombre : usuario.email;
    $('user-rol').textContent = ROLES[perfil.rol] || perfil.rol;

    // Mostrar paneles según rol
    $('panel-staff').hidden = !esStaff();
    $('panel-pendientes').hidden = !puedeResolver();
    $('ayuda-pendientes').hidden = !esGerenteOperaciones();
    $('panel-nuevo-empleado').hidden = true;

    empleadoActualId = perfil.empleado_id;
    mostrarApp();
    await refrescarTodo();
  }

  /**
   * Recarga todos los datos necesarios
   */
  async function refrescarTodo() {
    await cargarSaldos();
    await cargarFeriados();
    await Promise.all([
      cargarMisSolicitudes(),
      puedeResolver() ? cargarPendientes() : Promise.resolve()
    ]);
    await mostrarEmpleado(empleadoActualId || perfil.empleado_id);
  }

  /** Cargar Feriados */
  async function cargarFeriados() {
  const r = await db.from('feriados').select('fecha, fraccion');
  feriados = {};
  (r.data || []).forEach(function (f) {
    feriados[f.fecha] = Number(f.fraccion);
  });
 }
  /**
   * Carga los saldos de vacaciones de todos los empleados
   */
async function cargarSaldos() {
  const [respSaldos, respEmpleados] = await Promise.all([
    db.from('saldos_vacaciones').select('*').order('nombre'),
    db.from('empleados').select('id, puesto, departamento, fecha_ingreso, fecha_salida')
  ]);

  saldos = respSaldos.data || [];
  const empleadosList = respEmpleados.data || [];

  // Mezclar puesto/departamento/fechas en cada saldo, por empleado_id
  const porId = {};
  empleadosList.forEach(function (e) { porId[e.id] = e; });

  saldos.forEach(function (s) {
    const e = porId[s.empleado_id];
    if (e) {
      s.puesto = e.puesto;
      s.departamento = e.departamento;
      s.fecha_ingreso = e.fecha_ingreso;
      s.fecha_salida = e.fecha_salida;
    }
  });
  
  llenarFiltroDepartamentos();
  dibujarResumen();
  if ($('panel-dashboard') && !$('panel-dashboard').hidden) dibujarDashboard();
 }

  /**
   * Llena el select de departamentos con los valores únicos
   */
  function llenarFiltroDepartamentos() {
  const select = $('filtro-departamento');
  if (!select) return;

  const seleccionado = select.value;
  const departamentos = saldos
    .map(function (s) { return s.departamento; })
    .filter(function (d) { return !!d; });
  const unicos = [...new Set(departamentos)].sort();

  select.innerHTML = '<option value="">Todos</option>' +
    unicos.map(function (d) { return `<option value="${esc(d)}">${esc(d)}</option>`; }).join('');

  select.value = unicos.includes(seleccionado) ? seleccionado : '';
  }

  // ============ EMPLEADOS (STAFF) ============

  /**
   * Guarda un nuevo empleado en la BD
   */
  async function guardarEmpleado(evento) {
    evento.preventDefault();
    mensajeEmpleado('');

    const datos = {
      codigo: $('emp-codigo').value.trim(),
      nombre: $('emp-nombre').value.trim(),
      puesto: $('emp-puesto').value.trim(),
      departamento: $('emp-departamento').value.trim(),
      fecha_ingreso: $('emp-ingreso').value,
      tipo_pago: $('emp-tipo-pago').value,
      dias_anteriores_pendientes: Number($('emp-pendientes').value) || 0,
      estado: 'activo'
    };

    // Validar campos obligatorios
    if (!datos.codigo || !datos.nombre || !datos.fecha_ingreso) {
      mensajeEmpleado('Código, nombre y fecha de ingreso son obligatorios.', true);
      return;
     }
     if (datos.dias_anteriores_pendientes < 0) {
     mensajeEmpleado('Los días pendientes no pueden ser negativos.', true);
  return;
    }

    const boton = $('emp-guardar');
    boton.disabled = true;

    const respuesta = await db.from('empleados').insert(datos).select();

    boton.disabled = false;

    if (respuesta.error) {
      if (String(respuesta.error.message).toLowerCase().includes('duplicate')) {
        mensajeEmpleado('Ya existe un empleado con ese código.', true);
      } else {
        mensajeEmpleado(`No se pudo registrar: ${respuesta.error.message}`, true);
      }
      return;
    }

    $('form-empleado').reset();
    mensajeEmpleado('Empleado registrado correctamente. Recuerda crearle su usuario de acceso y vincularlo en perfiles.');
    await refrescarTodo();
  }

  /**
   * Muestra los datos de un empleado específico
   */
  async function mostrarEmpleado(empleadoId) {
    empleadoActualId = empleadoId;
    resaltarFila();

    const saldo = saldos.find(s => s.empleado_id === empleadoId);
    const esPropio = empleadoId === perfil.empleado_id;

    // Actualizar títulos
    $('titulo-empleado').textContent = esPropio ? 'Mis vacaciones' : (saldo ? saldo.nombre : 'Empleado');
    $('subtitulo-empleado').textContent = saldo
   ? `Código ${saldo.codigo} - Estado: ${ESTADOS[saldo.estado] || saldo.estado}${saldo.puesto ? ` - ${saldo.puesto}` : ''}${saldo.departamento ? ` (${saldo.departamento})` : ''} | Ingreso: ${fecha(saldo.fecha_ingreso)} | Antigüedad: ${saldo.antiguedad || '-'}`
   : '';

    // Mostrar/ocultar secciones
    $('btn-volver').hidden = esPropio;
    $('seccion-solicitudes').hidden = !esPropio;

    // Dibujar tarjetas de resumen
    dibujarTarjetas(saldo);

    // Cargar períodos y movimientos
    const [respPeriodos, respMovimientos] = await Promise.all([
      db
        .from('periodos_vacaciones')
        .select('id, anio_servicio, fecha_inicio, fecha_fin, dias_corresponden')
        .eq('empleado_id', empleadoId)
        .order('anio_servicio'),
      db
        .from('movimientos_vacaciones')
        .select('id, periodo_id, fecha, tipo, dias, motivo')
        .eq('empleado_id', empleadoId)
        .order('fecha', { ascending: false })
    ]);

    const periodos = respPeriodos.data || [];
    const movimientos = respMovimientos.data || [];

    dibujarPeriodos(periodos, movimientos);
    dibujarMovimientos(periodos, movimientos);
  }

  /**
 * Abre o cierra la tabla de resumen en pantalla completa
 */
function ampliarTabla(abrir) {
  const modal = $('modal-resumen');
  if (!modal) return;
  if (!abrir && modal.hidden) return;
  if (abrir && !modal.hidden) return;

  const ancla = $('anclaje-resumen');
  const wrap = $('wrap-resumen');
  const scrollY = window.scrollY;

  if (abrir) {
    ancla.style.minHeight = ancla.offsetHeight + 'px'; // reserva el espacio
    $('modal-cuerpo').appendChild(wrap);
    modal.hidden = false;
    document.body.style.overflow = 'hidden';
  } else {
    ancla.appendChild(wrap);
    modal.hidden = true;
    document.body.style.overflow = '';
    ancla.style.minHeight = '';
  }
  window.scrollTo(0, scrollY); // vuelve a la misma posición
 }

/**
 * Muestra u oculta el panel de dashboard
 */
function alternarDashboard() {
  const panel = $('panel-dashboard');
  if (!panel) return;

  const abrir = panel.hidden;
  panel.hidden = !abrir;
  $('btn-dashboard').textContent = abrir ? 'Ocultar dashboard' : 'Ver dashboard';

  if (abrir) {
    dibujarDashboard();
    panel.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

/**
 * Calcula y dibuja los indicadores del dashboard a partir de saldos
 * Ahora con filtro por estado y lista de alertas
 */
function dibujarDashboard() {
  const cajaKpis = $('dash-kpis');
  const cajaDepto = $('dash-departamentos');
  const cajaAlertas = $('dash-alertas');
  const filtroEstado = $('filtro-dash-estado') ? $('filtro-dash-estado').value : 'activo';
  
  if (!cajaKpis || !cajaDepto || !cajaAlertas) return;

  // Filtrar según estado seleccionado
  const listaFiltrada = saldos.filter(s => {
    if (filtroEstado === 'activo') return s.estado === 'activo';
    if (filtroEstado === 'inactivo') return s.estado !== 'activo';
    return true; // todos
  });

  // ========== KPIs ==========
  const total = listaFiltrada.length;
  const conAlerta = listaFiltrada.filter(s => s.alerta_tope && s.estado === 'activo').length;
  const diasDisponibles = suma(listaFiltrada, 'saldo_disponible');
  const diasAnteriores = suma(listaFiltrada, 'saldo_anteriores');
  const diasPendientes = suma(listaFiltrada, 'saldo_pendiente');

  const kpi = (etiqueta, valor, clase, nota) => `<div class="card ${clase || ''}">
      <div class="etiqueta">${esc(etiqueta)}</div>
      <div class="valor">${esc(valor)}</div>
      ${nota ? `<div class="nota-tarjeta">${esc(nota)}</div>` : ''}
    </div>`;

  const tituloEstado = filtroEstado === 'todos' ? 'Empleados (todos)' : 
                       filtroEstado === 'activo' ? 'Empleados activos' : 'Empleados inactivos';
  
  cajaKpis.innerHTML =
    kpi(tituloEstado, num(total), '') +
    kpi('Días disponibles', num(diasDisponibles), 'destacada') +
    kpi('Días de años anteriores', num(diasAnteriores),
        diasAnteriores > 0 ? 'alerta' : '', 'Riesgo de perderse por el tope') +
    kpi('Con alerta de tope', num(conAlerta),
        conAlerta > 0 ? 'alerta' : '', 'Activos con más de dos períodos') +
    kpi('Días pendientes', num(diasPendientes),
        diasPendientes > 0 ? 'alerta' : '', 'Solicitudes sin resolver');

  // ========== Promedio por departamento ==========
  const porDepto = {};
  listaFiltrada.filter(s => s.departamento).forEach(s => {
    (porDepto[s.departamento] = porDepto[s.departamento] || []).push(s);
  });

  const filas = Object.keys(porDepto).sort().map(d => ({
    departamento: d,
    empleados: porDepto[d].length,
    promedio: suma(porDepto[d], 'saldo_disponible') / porDepto[d].length
  }));

  const maxProm = Math.max.apply(null, filas.map(f => f.promedio).concat([1]));

  cajaDepto.innerHTML = filas.length
    ? filas.map(f => `
        <div class="dash-fila">
          <div class="dash-etiqueta">${esc(f.departamento)} <span>(${num(f.empleados)})</span></div>
          <div class="dash-barra-fondo">
            <div class="dash-barra" style="width:${(f.promedio / maxProm * 100).toFixed(1)}%"></div>
          </div>
          <div class="dash-valor">${num(Math.round(f.promedio * 10) / 10)} días</div>
        </div>`).join('')
    : '<p class="vacio">No hay departamentos registrados según el filtro.</p>';

  // ========== Alertas destacadas ==========
  const empleadosConAlerta = listaFiltrada
    .filter(s => s.alerta_tope && s.estado === 'activo')
    .sort((a, b) => b.saldo_anteriores - a.saldo_anteriores) // orden descendente por días anteriores
  
  if (empleadosConAlerta.length === 0) {
    cajaAlertas.innerHTML = '<p class="vacio">No hay empleados con alerta de tope según el filtro.</p>';
  } else {
    cajaAlertas.innerHTML = empleadosConAlerta.map(e => `
      <div class="dash-alerta-card">
        <div class="dash-alerta-header">
          <div class="dash-alerta-nombre">${esc(e.codigo)} — ${esc(e.nombre)}</div>
          <span class="dash-alerta-badge">Tope</span>
        </div>
        <div class="dash-alerta-info">
          ${esc(e.departamento || '-')}${e.puesto ? ' • ' + esc(e.puesto) : ''}
        </div>
        <div class="dash-alerta-detalles">
          <strong>${num(e.saldo_anteriores)}</strong> días de años anteriores<br>
          <strong>${num(e.saldo_disponible)}</strong> días totales disponibles<br>
          Período actual: <strong>${num(e.saldo_periodo_actual)}</strong> días<br>
          Períodos acumulados: <strong>${num(e.anios_cumplidos || 0)}</strong> años<br>
          <small style="color:var(--amarillo)">Coordina con RRHH para programar vacaciones</small>
        </div>
      </div>
    `).join('');
  }
}

   //Dibujar Excel
  async function exportarExcel() {
  if (!window.ExcelJS) {
    window.alert('No se pudo cargar la librería de Excel. Revisa tu conexión.');
    return;
  }

  const lista = obtenerListaFiltrada();
  if (!lista.length) {
    window.alert('No hay empleados para exportar con ese filtro.');
    return;
  }

  const estadoTxt = $('filtro-estado').selectedOptions[0].textContent;
  const deptoTxt = $('filtro-departamento').value || 'Todos';
  const ahora = new Date();
  const COLS = 13;

  const wb = new ExcelJS.Workbook();
  wb.creator = 'Control de vacaciones';
  const ws = wb.addWorksheet('Resumen', {
    views: [{ state: 'frozen', ySplit: 5 }]
  });

  // ----- Encabezado del reporte -----
  ws.mergeCells(1, 1, 1, COLS);
  ws.getCell('A1').value = 'CONTROL DE VACACIONES — RESUMEN GENERAL';
  ws.getCell('A1').font = { bold: true, size: 16, color: { argb: 'FF1F3864' } };
  ws.getRow(1).height = 26;

  ws.mergeCells(2, 1, 2, COLS);
  ws.getCell('A2').value = `Filtros: Estado = ${estadoTxt} | Departamento = ${deptoTxt}`;

  ws.mergeCells(3, 1, 3, COLS);
  ws.getCell('A3').value =
    `Generado el ${ahora.toLocaleDateString('es-HN')} a las ${ahora.toLocaleTimeString('es-HN')} por ${$('user-nombre').textContent}`;

  ws.getCell('A2').font = { size: 10, color: { argb: 'FF5F6B7A' } };
  ws.getCell('A3').font = { size: 10, color: { argb: 'FF5F6B7A' } };

  // ----- Fila de títulos de columna (fila 5) -----
  const titulos = ['Código', 'Nombre', 'Puesto', 'Departamento', 'Ingreso', 'Antigüedad',
                   'Salida', 'Estado', 'Período actual', 'Anteriores', 'Anticipadas',
                   'Pendiente', 'Disponible'];
  const anchos = [12, 30, 24, 22, 13, 24, 13, 13, 14, 12, 13, 12, 13];

  const filaTitulos = ws.getRow(5);
  titulos.forEach((t, i) => {
    const c = filaTitulos.getCell(i + 1);
    c.value = t;
    c.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F3864' } };
    c.alignment = { vertical: 'middle', horizontal: i >= 8 ? 'right' : 'left', wrapText: true };
    ws.getColumn(i + 1).width = anchos[i];
  });
  filaTitulos.height = 24;

  // ----- Datos -----
  lista.forEach((s) => {
    const fila = ws.addRow([
      s.codigo,
      s.nombre,
      s.puesto || '-',
      s.departamento || '-',
      fecha(s.fecha_ingreso),
      s.antiguedad || '-',
      fecha(s.fecha_salida),
      ESTADOS[s.estado] || s.estado,
      Number(s.saldo_periodo_actual || 0),
      Number(s.saldo_anteriores || 0),
      Number(s.anticipadas || 0),
      Number(s.saldo_pendiente || 0),
      Number(s.saldo_disponible || 0)
    ]);
    for (let c = 9; c <= COLS; c++) {
      fila.getCell(c).numFmt = '0.##';
      fila.getCell(c).alignment = { horizontal: 'right' };
    }
    fila.getCell(COLS).font = { bold: true };
  });

  // ----- Fila de totales -----
  const primera = 6;
  const ultima = 5 + lista.length;
  const totales = ws.addRow([]);
  totales.getCell(1).value = 'TOTAL';
  for (let c = 9; c <= COLS; c++) {
    const letra = ws.getColumn(c).letter;
    totales.getCell(c).value = { formula: `SUM(${letra}${primera}:${letra}${ultima})` };
    totales.getCell(c).numFmt = '0.##';
    totales.getCell(c).alignment = { horizontal: 'right' };
  }
  totales.eachCell({ includeEmpty: true }, (cell, n) => {
    if (n > COLS) return;
    cell.font = { bold: true, color: { argb: 'FF1F3864' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE8EEF9' } };
  });

  // ----- Bordes y filas alternadas -----
  for (let r = 5; r <= totales.number; r++) {
    for (let c = 1; c <= COLS; c++) {
      const cell = ws.getCell(r, c);
      cell.border = {
        top: { style: 'thin', color: { argb: 'FFD9DFEA' } },
        bottom: { style: 'thin', color: { argb: 'FFD9DFEA' } },
        left: { style: 'thin', color: { argb: 'FFD9DFEA' } },
        right: { style: 'thin', color: { argb: 'FFD9DFEA' } }
      };
      if (r > 5 && r < totales.number && r % 2 === 1) {
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF5F7FB' } };
      }
    }
  }

  // ----- Filtros automáticos y configuración de impresión -----
  ws.autoFilter = { from: { row: 5, column: 1 }, to: { row: 5, column: COLS } };
  ws.pageSetup = {
    orientation: 'landscape',
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    printTitlesRow: '5:5'
  };

  // ----- Descargar -----
  const buffer = await wb.xlsx.writeBuffer();
  const blob = new Blob([buffer], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `Resumen_vacaciones_${ahora.toLocaleDateString('en-CA')}.xlsx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
 }
 
  // ============ SOLICITUDES DEL COLABORADOR ============

  /**
   * Carga las solicitudes del usuario actual
   */
  async function cargarMisSolicitudes() {
  const respuesta = await db
    .from('solicitudes_vacaciones')
    .select('id, fecha_inicio, fecha_fin, dias_solicitados, estado, nota, respuesta, created_at, visto_por_empleado')
    .eq('empleado_id', perfil.empleado_id)
    .order('created_at', { ascending: false });

  misSolicitudes = respuesta.data || [];
  dibujarMisSolicitudes();
  dibujarAvisoRespuestas();
}

function dibujarAvisoRespuestas() {
  const caja = $('aviso-respuestas');
  if (!caja) return;

  const nuevas = misSolicitudes.filter(s => s.estado !== 'pendiente' && !s.visto_por_empleado);
  if (!nuevas.length) { caja.hidden = true; return; }

  caja.innerHTML = nuevas.map(s => {
    const aprobada = s.estado === 'aprobada';
    return `<div class="aviso-item ${aprobada ? 'ok' : 'no'}">
      Tu solicitud del <strong>${esc(fecha(s.fecha_inicio))}</strong> al
      <strong>${esc(fecha(s.fecha_fin))}</strong> fue
      <strong>${aprobada ? 'aprobada' : 'rechazada'}</strong>.
      ${s.respuesta ? `<br><small>Respuesta: ${esc(s.respuesta)}</small>` : ''}
    </div>`;
  }).join('') + '<button id="btn-cerrar-aviso" class="btn-chico" type="button">Entendido</button>';

  caja.hidden = false;
  $('btn-cerrar-aviso').addEventListener('click', async function () {
    await db.rpc('marcar_solicitudes_vistas');
    caja.hidden = true;
    await cargarMisSolicitudes();
  });
}

  /**
   * Dibuja la tabla de solicitudes del usuario
   */
  function dibujarMisSolicitudes() {
    const cuerpo = $('tabla-solicitudes').querySelector('tbody');

    if (!misSolicitudes.length) {
      cuerpo.innerHTML = '<tr><td colspan="7" class="vacio">Todavía no has hecho solicitudes.</td></tr>';
      return;
    }

    cuerpo.innerHTML = misSolicitudes.map(s => {
      const acciones = s.estado === 'pendiente'
        ? `<div class="acciones-celda">
             <button class="btn-chico" data-accion="editar" data-id="${esc(s.id)}">Editar</button>
             <button class="btn-chico btn-peligro" data-accion="borrar" data-id="${esc(s.id)}">Eliminar</button>
           </div>`
        : '-';

      return `<tr>
        <td>${esc(fecha(s.fecha_inicio))}</td>
        <td>${esc(fecha(s.fecha_fin))}</td>
        <td class="num">${esc(num(s.dias_solicitados))}</td>
        <td><span class="estado ${esc(s.estado)}">${esc(ESTADOS_SOLICITUD[s.estado] || s.estado)}</span></td>
        <td class="texto">${esc(s.nota || '')}</td>
        <td class="texto">${esc(s.estado === 'pendiente' ? '' : (s.respuesta || ''))}</td>
        <td class="acciones">${acciones}</td>
      </tr>`;
    }).join('');
  }

  /**
   * Recalcula los días hábiles entre las fechas seleccionadas
   */
  function recalcularDias() {
    const dias = diasHabiles($('sol-inicio').value, $('sol-fin').value);
    $('sol-dias').value = dias > 0 ? dias : '';
  }

  /**
   * Guarda una nueva solicitud o actualiza una existente
   */
  async function guardarSolicitud(evento) {
    evento.preventDefault();
    mensajeSolicitud('');

    const inicio = $('sol-inicio').value;
    const fin = $('sol-fin').value;
    const dias = Number($('sol-dias').value);
    const nota = $('sol-nota').value.trim();

        // Validaciones
    if (!inicio || !fin) {
      mensajeSolicitud('Elige las dos fechas.', true);
      return;
    }
    if (fin < inicio) {
      mensajeSolicitud('La fecha final no puede ser anterior a la inicial.', true);
      return;
    }
    if (!(dias > 0)) {
      mensajeSolicitud('Los días deben ser mayores a cero.', true);
      return;
    }

    const miSaldo = saldos.find(s => s.empleado_id === perfil.empleado_id);
    if (miSaldo) {
      const enEdicion = editandoId ? misSolicitudes.find(x => x.id === editandoId) : null;
      const otras = Number(miSaldo.saldo_pendiente) - (enEdicion ? Number(enEdicion.dias_solicitados) : 0);
      const libre = Math.max(Number(miSaldo.saldo_disponible) - otras, 0);
      if (dias > libre) {
        mensajeSolicitud(
          `Solo tienes ${num(libre)} días disponibles para solicitar${otras > 0 ? ' (descontando tus solicitudes pendientes)' : ''}. Si necesitas más, habla con RRHH.`,
          true
        );
        return;
      }
    }
     const datos = {
      fecha_inicio: inicio,
      fecha_fin: fin,
      dias_solicitados: dias,
      nota: nota || null
    };

    const boton = $('sol-guardar');
    boton.disabled = true;

    let respuesta;
    const editando = editandoId;

    if (editando) {
      // Actualizar solicitud existente
      respuesta = await db.from('solicitudes_vacaciones').update(datos).eq('id', editando).select();
      if (!respuesta.error && (!respuesta.data || !respuesta.data.length)) {
        boton.disabled = false;
        mensajeSolicitud('No se pudo editar. Es posible que ya fue resuelta.', true);
        salirDeEdicion();
        await refrescarTodo();
        return;
      }
    } else {
      // Crear nueva solicitud
      datos.empleado_id = perfil.empleado_id;
      respuesta = await db.from('solicitudes_vacaciones').insert(datos).select();
    }

    boton.disabled = false;

    if (respuesta.error) {
      mensajeSolicitud(`No se pudo guardar: ${respuesta.error.message}`, true);
      return;
    }

    salirDeEdicion();
    mensajeSolicitud(editando ? 'Solicitud actualizada.' : 'Solicitud enviada. Queda pendiente de aprobación.');
    await cargarMisSolicitudes();
    if (puedeResolver()) {
      await cargarPendientes();
    }
  }



  /**
   * Entra en modo edición de una solicitud
   */
  function entrarEnEdicion(solicitud) {
    editandoId = solicitud.id;
    $('sol-inicio').value = solicitud.fecha_inicio;
    $('sol-fin').value = solicitud.fecha_fin;
    $('sol-dias').value = solicitud.dias_solicitados;
    $('sol-nota').value = solicitud.nota || '';
    $('sol-guardar').textContent = 'Guardar cambios';
    $('sol-cancelar').hidden = false;
    mensajeSolicitud('');
    $('form-solicitud').scrollIntoView({ behavior: 'smooth', block: 'center' });
  }

  /**
   * Sale del modo edición
   */
  function salirDeEdicion() {
    editandoId = null;
    $('form-solicitud').reset();
    $('sol-guardar').textContent = 'Solicitar';
    $('sol-cancelar').hidden = true;
  }

  /**
   * Maneja clicks en la tabla de mis solicitudes
   */
  async function alClicMisSolicitudes(evento) {
    const boton = evento.target.closest('button[data-accion]');
    if (!boton) return;

    const id = boton.getAttribute('data-id');
    const accion = boton.getAttribute('data-accion');

    if (accion === 'editar') {
      const solicitud = misSolicitudes.find(s => s.id === id);
      if (solicitud) {
        entrarEnEdicion(solicitud);
      }
      return;
    }

    if (accion === 'borrar') {
      if (!window.confirm('¿Eliminar esta solicitud?')) return;

      boton.disabled = true;
      const respuesta = await db.from('solicitudes_vacaciones').delete().eq('id', id).select();

      if (respuesta.error || !respuesta.data || !respuesta.data.length) {
        mensajeSolicitud('No se pudo eliminar. Es posible que ya fue resuelta.', true);
      } else {
        if (editandoId === id) {
          salirDeEdicion();
        }
        mensajeSolicitud('Solicitud eliminada.');
      }

      await cargarMisSolicitudes();
      if (puedeResolver()) {
        await cargarPendientes();
      }
    }
  }

  // ============ SOLICITUDES PENDIENTES (STAFF) ============

  /**
   * Carga las solicitudes pendientes de aprobación
   * Staff: todas las solicitudes
   * Gerente Operaciones: solo de empleados con puesto "Gerente"
   */
  async function cargarPendientes() {
    const respuesta = await db
      .from('solicitudes_vacaciones')
      .select('id, empleado_id, fecha_inicio, fecha_fin, dias_solicitados, nota, created_at, empleados(codigo, nombre, puesto)')
      .eq('estado', 'pendiente')
      .order('created_at', { ascending: true });

    let lista = respuesta.data || [];

    // Filtrar según rol
    if (esGerenteOperaciones()) {
      lista = lista.filter(s => {
        const emp = obtenerEmpleado(s);
        const puesto = emp && emp.puesto ? String(emp.puesto).toLowerCase() : '';
        return puesto.includes('gerente');
      });
    }

    dibujarPendientes(lista);
  }

  // llamada: marcarUrgencia(lista);
function diasEntre(desde, hasta) {
  const a = new Date(desde + 'T00:00:00');
  const b = new Date(hasta + 'T00:00:00');
  return Math.round((b - a) / 86400000);
}

function estadoUrgencia(s) {
  const d = new Date();
  const hoy = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const faltan = diasEntre(hoy, s.fecha_inicio);                 // días para que empiece
  const espera = diasEntre(String(s.created_at).slice(0, 10), hoy); // días sin respuesta
  if (faltan < 0) return { clase: 'vencida', texto: 'Vencida' };
  if (faltan <= 3) return { clase: 'urgente', texto: 'Urgente' };
  if (espera > 2) return { clase: 'espera', texto: `${espera} días sin respuesta` };
  return null;
}

function marcarUrgencia(lista) {
  const caja = $('aviso-urgentes');
  if (!caja) return;
  const n = lista.filter(s => s.empleado_id !== perfil.empleado_id && estadoUrgencia(s)).length;
  caja.textContent = n ? `⚠️ ${n} solicitud${n === 1 ? '' : 'es'} requiere${n === 1 ? '' : 'n'} atención.` : '';
  caja.hidden = !n;
}
  /**
   * Dibuja la tabla de solicitudes pendientes
   */
  function dibujarPendientes(lista) {
    const cuerpo = $('tabla-pendientes').querySelector('tbody');

    marcarUrgencia(lista); // antes del return, para que el aviso se oculte si la lista queda vacía

    if (!lista.length) {
      cuerpo.innerHTML = '<tr><td colspan="7" class="vacio">No hay solicitudes pendientes.</td></tr>';
      return;
    }

    cuerpo.innerHTML = lista.map(s => {
      const emp = obtenerEmpleado(s);
      const nombre = emp ? `${emp.codigo} - ${emp.nombre}` : '-';
      const puesto = emp && emp.puesto ? emp.puesto : '-';
      const propia = s.empleado_id === perfil.empleado_id;
      const urg = estadoUrgencia(s);
      const etiqueta = urg ? ` <span class="etq-urg ${urg.clase}">${esc(urg.texto)}</span>` : '';

      const acciones = propia
        ? '<span class="ayuda">Tu solicitud la resuelve otra persona</span>'
        : `<div class="acciones-celda">
             <button class="btn-chico btn-ok" data-accion="aprobar" data-id="${esc(s.id)}">Aprobar</button>
             <button class="btn-chico btn-peligro" data-accion="rechazar" data-id="${esc(s.id)}">Rechazar</button>
           </div>`;

      return `<tr>
        <td>${esc(nombre)}${etiqueta}</td>
        <td>${esc(puesto)}</td>
        <td>${esc(fecha(s.fecha_inicio))}</td>
        <td>${esc(fecha(s.fecha_fin))}</td>
        <td class="num">${esc(num(s.dias_solicitados))}</td>
        <td class="texto">${esc(s.nota || '')}</td>
        <td class="acciones">${acciones}</td>
      </tr>`;
    }).join('');
}

  /**
   * Maneja clicks en la tabla de solicitudes pendientes
   */
  async function alClicPendientes(evento) {
    const boton = evento.target.closest('button[data-accion]');
    if (!boton) return;

    const id = boton.getAttribute('data-id');
    const accion = boton.getAttribute('data-accion');
    let respuesta;

    if (accion === 'aprobar') {
      if (!window.confirm('¿Aprobar esta solicitud?')) return;
      boton.disabled = true;
      respuesta = await db.rpc('aprobar_solicitud', { p_solicitud: id });
    } else if (accion === 'rechazar') {
      const motivo = window.prompt('Motivo del rechazo (opcional):');
      if (motivo === null) return;
      boton.disabled = true;
      respuesta = await db.rpc('rechazar_solicitud', {
        p_solicitud: id,
        p_respuesta: motivo.trim() || null
      });
    }

    if (respuesta.error) {
      window.alert(respuesta.error.message);
      boton.disabled = false;
      return;
    }

    await refrescarTodo();
  }

  // ============ DIBUJO / PRESENTACIÓN ============

  /**
   * Dibuja las tarjetas de resumen de saldos
   */
  function dibujarTarjetas(s) {
  const caja = $('tarjetas');
  const aviso = $('aviso-saldo');
  aviso.hidden = true;

  if (!s) {
    caja.innerHTML = '<p class="vacio">No hay datos de saldo para mostrar.</p>';
    return;
  }

  const tarjeta = (etiqueta, valor, clase, nota) => `<div class="card ${clase || ''}">
      <div class="etiqueta">${esc(etiqueta)}</div>
      <div class="valor">${esc(num(valor))}</div>
      ${nota ? `<div class="nota-tarjeta">${esc(nota)}</div>` : ''}
    </div>`;

  const cumplioAnio = Number(s.anios_cumplidos) >= 1;

  caja.innerHTML =
    tarjeta('Saldo disponible', s.saldo_disponible, 'destacada') +
    (cumplioAnio
      ? tarjeta('Del período actual', s.saldo_periodo_actual, '',
          `Te corresponden ${num(Number(s.tope_dias) / 2)} días por período`) +
        tarjeta('De períodos anteriores', s.saldo_anteriores,
          Number(s.saldo_anteriores) > 0 ? 'alerta' : '', 'Días de años anteriores sin tomar')
      : '') +
    tarjeta('En solicitudes pendientes', s.saldo_pendiente, Number(s.saldo_pendiente) > 0 ? 'alerta' : '') +
    (Number(s.anticipadas) > 0
      ? tarjeta('Días anticipados', s.anticipadas, '', 'Se descuentan de tus próximos días')
      : '') +
    (cumplioAnio
      ? tarjeta('Proporcional estimado (no disponible)', s.proporcional, 'provisional',
          `Es un estimado. El ${fecha(s.fecha_consolidacion)} recibes ${num(s.dias_periodo)} días`)
      : '');

  const avisos = [];
  if (!cumplioAnio) {
    avisos.push(`Aún no cumples tu primer año. Tendrás derecho a ${num(s.dias_periodo)} días el ${fecha(s.fecha_consolidacion)}.`);
  }
  if (s.alerta_tope) {
    avisos.push(`Tienes más de dos períodos acumulados (tope de ${num(s.tope_dias)} días). Coordina con RRHH para programar tus vacaciones.`);
  }
  aviso.textContent = avisos.join(' ');
  aviso.hidden = avisos.length === 0;
 }

 function obtenerListaFiltrada() {
  const filtroEstado = $('filtro-estado') ? $('filtro-estado').value : 'todos';
  const filtroDepto = $('filtro-departamento') ? $('filtro-departamento').value : '';
  const texto = $('buscar-empleado')
    ? $('buscar-empleado').value.trim().toLowerCase()
    : '';

  return saldos.filter(function (s) {
    if (filtroEstado === 'activo' && s.estado !== 'activo') return false;
    if (filtroEstado === 'inactivo' && s.estado === 'activo') return false;
    if (filtroDepto && s.departamento !== filtroDepto) return false;
    if (texto) {
      const contenido = [
        s.codigo, s.nombre, s.puesto, s.departamento,
        fecha(s.fecha_ingreso), fecha(s.fecha_salida),
        ESTADOS[s.estado] || s.estado,
        s.antiguedad
      ].join(' ').toLowerCase();
      if (!contenido.includes(texto)) return false;
    }
    return true;
  });
}
/**
 * Dibuja la tabla de resumen de empleados
 */
function dibujarResumen() {
  const cuerpo = $('tabla-resumen').querySelector('tbody');
  const lista = obtenerListaFiltrada();

  // Mostrar mensaje si no hay resultados
  if (!lista.length) {
    cuerpo.innerHTML = '<tr><td colspan="13" class="vacio">Sin empleados con ese filtro.</td></tr>';
    return;
  }

  // Generar filas de la tabla
  cuerpo.innerHTML = lista.map(function (s) {
    return `<tr data-id="${esc(s.empleado_id)}">
      <td>${esc(s.codigo)}</td>
      <td>${esc(s.nombre)}</td>
      <td>${esc(s.puesto || '-')}</td>
      <td>${esc(s.departamento || '-')}</td>
      <td>${esc(fecha(s.fecha_ingreso))}</td>
      <td>${esc(s.antiguedad || '-')}</td>
      <td>${esc(fecha(s.fecha_salida))}</td>
      <td>${esc(ESTADOS[s.estado] || s.estado)}</td>
      <td class="num">${esc(num(s.saldo_periodo_actual))}</td>
      <td class="num">${esc(num(s.saldo_anteriores))}</td>
      <td class="num">${esc(num(s.anticipadas))}</td>
      <td class="num">${esc(num(s.saldo_pendiente))}</td>
      <td class="num"><strong>${esc(num(s.saldo_disponible))}</strong></td>
    </tr>`;
  }).join('');

  // Asignar evento de click a cada fila (con cierre de modal incluido)
  cuerpo.querySelectorAll('tr[data-id]').forEach(function (fila) {
    fila.addEventListener('click', function () {
      if (!$('modal-resumen').hidden) return; // modal abierto: ignorar
      mostrarEmpleado(fila.getAttribute('data-id'));
    });
  });

  resaltarFila();
}

  /**
   * Resalta la fila del empleado actualmente seleccionado
   */
  function resaltarFila() {
    document.querySelectorAll('#tabla-resumen tbody tr').forEach(fila => {
      fila.classList.toggle('activa', fila.getAttribute('data-id') === empleadoActualId);
    });
  }

  /**
   * Dibuja la tabla de períodos de vacaciones
   */
  function dibujarPeriodos(periodos, movimientos) {
    const cuerpo = $('tabla-periodos').querySelector('tbody');

    if (!periodos.length) {
      cuerpo.innerHTML = '<tr><td colspan="7" class="vacio">Todavía no hay años de servicio completados.</td></tr>';
      return;
    }

    cuerpo.innerHTML = periodos.map(p => {
      const delPeriodo = movimientos.filter(m => m.periodo_id === p.id);
      const ganado = suma(delPeriodo.filter(m => m.tipo === 'acumulacion'), 'dias');
      const tomados = suma(delPeriodo.filter(m => m.tipo === 'disfrute'), 'dias');
      const anticipados = suma(delPeriodo.filter(m => m.tipo === 'anticipo'), 'dias');
      const sinMovimientos = ganado === 0 && tomados === 0 && anticipados === 0;
      const quedan = ganado - tomados - anticipados;
      const textoQuedan = sinMovimientos ? 'En curso' : num(quedan);

      return `<tr>
        <td>${esc(p.anio_servicio)}</td>
        <td>${esc(fecha(p.fecha_inicio))}</td>
        <td>${esc(fecha(p.fecha_fin))}</td>
        <td class="num">${esc(num(p.dias_corresponden))}</td>
        <td class="num">${esc(num(tomados))}</td>
        <td class="num">${esc(num(anticipados))}</td>
        <td class="num ${quedan < 0 ? 'neg' : ''}">${esc(textoQuedan)}</td>
      </tr>`;
    }).join('');
  }

  /**
   * Dibuja la tabla de movimientos de vacaciones
   */
  function dibujarMovimientos(periodos, movimientos) {
    const cuerpo = $('tabla-movimientos').querySelector('tbody');

    if (!movimientos.length) {
      cuerpo.innerHTML = '<tr><td colspan="5" class="vacio">Sin movimientos registrados.</td></tr>';
      return;
    }

    // Mapear períodos por ID
    const anios = {};
    periodos.forEach(p => {
      anios[p.id] = p.anio_servicio;
    });

    cuerpo.innerHTML = movimientos.map(m => {
      const anio = m.periodo_id && anios[m.periodo_id] ? anios[m.periodo_id] : '-';
      return `<tr>
        <td>${esc(fecha(m.fecha))}</td>
        <td><span class="tipo ${esc(m.tipo)}">${esc(TIPOS[m.tipo] || m.tipo)}</span></td>
        <td>${esc(anio)}</td>
        <td class="num ${Number(m.dias) < 0 ? 'neg' : ''}">${esc(num(m.dias))}</td>
        <td class="motivo">${esc(m.motivo || '')}</td>
      </tr>`;
    }).join('');
  }

  // ============ INICIALIZACIÓN GENERAL ============

  document.addEventListener('DOMContentLoaded', iniciar);
})();