import { esAppNativa } from '@/native/airos';
import { useCallback, useEffect, useMemo, useState } from 'react';
import type { FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { toast } from 'react-hot-toast';
import {
    ArrowLeftIcon,
    ArrowPathIcon,
    CheckCircleIcon,
    ClipboardDocumentIcon,
    MapPinIcon,
} from '@heroicons/react/24/outline';

import client from '../../api/axios';
import { useSync } from '@/context/sync/context';
import { cachedRequest, getCachedValue, setCachedValue } from '../../offline/db';
import { apiErrorMessage } from '@/utils/apiError';
import SugerenciaNap from '@/components/naps/SugerenciaNap';
import EstadoOnuNueva from './EstadoOnuNueva';
import SelectorOnu from './SelectorOnu';
import ProrrateoInstalacion from './ProrrateoInstalacion';
import { SERIE_MINIMA, normalizarSerie } from './onu';
import { modoRouter } from '@/utils/accesoRed';
import ResumenCobro from '@/components/cobro/ResumenCobro';
import type { Cobro } from '@/components/cobro/imagenCobro';
import { claveResultado, guardarActivacion, terminarActivacion } from './activacionesPendientes';
import { useBrand } from '@/context/brand/useBrand';
import { BOTON_EXITO, BOTON_PRIMARIO, BOTON_SECUNDARIO, CAMPO, ETIQUETA_CAMPO, TARJETA } from './estilo';

interface Opcion {
    id: number;
    nombre: string;
}

interface Catalogo {
    solicitud: {
        id: number;
        version: number;
        nombre?: string | null;
        telefono?: string | null;
        direccion?: string | null;
        zona_id?: number | null;
        plan_id?: number | null;
        descripcion?: string | null;
        cliente_id?: number | null;
        contrato?: string | null;
        onu_id?: number | null;
    };
    zonas: (Opcion & { plantilla_id?: number | null })[];
    zona_id?: number | null;
    infraestructura?: {
        router?: Opcion & { modo: string } | null;
        olt?: Opcion | null;
        red?: Opcion & { cidr?: string } | null;
        /** Con pool de antenas en el MikroTik, la IP de la antena la da el sistema. */
        pool_antenas?: Opcion & { cidr?: string } | null;
        planes: (Opcion & { precio: number })[];
        naps: (Opcion & { capacidad: number })[];
        plantilla_id?: number | null;
    } | null;
    plantillas: (Opcion & { dia_pago?: number })[];
    onus: { id: number; identificador: string; modelo?: string | null }[];
    usuario_pppoe: string;
}

interface Resultado {
    orden_id?: number;
    /** Antena: la configuración que aplica el asistente (o por qué no se pudo armar). */
    antena?: { plantilla: unknown; aviso: string | null } | null;
    cliente_id: number;
    contrato: string;
    nombre: string;
    plan: string;
    modo: string;
    tipo_conexion?: 'fibra' | 'radio';
    ip_antena?: string | null;
    usuario_pppoe?: string | null;
    password_pppoe?: string | null;
    ip?: string | null;
    onu?: string | null;
    senal?: { potencia?: string; estado?: string; recomendacion?: string } | null;
    cambios: string[];
    /** WiFi que el sistema le pone solo a la ONU en cuanto se reporta (con el PPPoE del cliente). */
    /** automatica false: ZTE sin ACS, el técnico lo pone a mano. */
    wifi?: { red: string; clave: string; automatica: boolean } | null;
    meses_gratis?: number;
    cobro?: Cobro | null;
}

interface Formulario {
    nombre: string;
    telefono: string;
    direccion: string;
    zona_id: string;
    plan_id: string;
    plantilla_id: string;
    contrato_apartado: string;
    onu: string;
    caja_nap_id: string;
    puerto_nap: string;
    latitud: string;
    longitud: string;
    mac_address: string;
    meses_gratis: string;
    /** '' = según la zona (sin OLT, antena). */
    tipo_conexion?: '' | 'fibra' | 'radio';
    ip_antena?: string;
}

const VACIO: Formulario = {
    nombre: '', telefono: '', direccion: '', zona_id: '', plan_id: '', plantilla_id: '',
    contrato_apartado: '', onu: '', caja_nap_id: '', puerto_nap: '', latitud: '', longitud: '',
    mac_address: '', meses_gratis: '1', tipo_conexion: '', ip_antena: '',
};

const NUEVO = '__nuevo';
const OTRO = '__otro';


const etiqueta = ETIQUETA_CAMPO;
const campo = `${CAMPO} min-h-11`;
const tarjeta = `${TARJETA} space-y-4 p-4`;

/** Nueva solicitud levantada por el técnico en el domicilio; luego se activa. */
function NuevaSolicitud() {
    const navigate = useNavigate();
    const [datos, setDatos] = useState({ nombre: '', telefono: '', direccion: '' });
    const [guardando, setGuardando] = useState(false);

    const guardar = async (e: FormEvent) => {
        e.preventDefault();
        setGuardando(true);
        try {
            const { data } = await client.post<{ id: number }>('/ordenes/', {
                tipo: 'instalacion',
                prospecto_nombre: datos.nombre.trim(),
                prospecto_telefono: datos.telefono.trim() || null,
                prospecto_direccion: datos.direccion.trim(),
                motivo: 'Solicitud del técnico',
            });
            navigate(`/tech/activar/${data.id}`, { replace: true });
        } catch (error) {
            toast.error(apiErrorMessage(error, 'No se pudo registrar la solicitud'));
        } finally {
            setGuardando(false);
        }
    };

    return (
        <form onSubmit={guardar} className={tarjeta}>
            <p className="text-sm text-slate-500">Registra los datos del cliente. Después eliges zona, plan y equipo para activarlo.</p>
            <label className="block"><span className={etiqueta}>Nombre completo</span>
                <input required minLength={2} value={datos.nombre} onChange={(e) => setDatos({ ...datos, nombre: e.target.value })} className={campo} /></label>
            <label className="block"><span className={etiqueta}>Teléfono</span>
                <input inputMode="tel" value={datos.telefono} onChange={(e) => setDatos({ ...datos, telefono: e.target.value })} className={campo} /></label>
            <label className="block"><span className={etiqueta}>Dirección</span>
                <input required minLength={5} value={datos.direccion} onChange={(e) => setDatos({ ...datos, direccion: e.target.value })} className={campo} /></label>
            <button disabled={guardando} className={`${BOTON_PRIMARIO} h-12`}>
                {guardando ? 'Guardando...' : 'Continuar'}
            </button>
        </form>
    );
}

export default function TechActivar() {
    const { ordenId } = useParams();
    const navigate = useNavigate();
    const { online } = useSync();
    const esNueva = ordenId === 'nueva';
    const claveBorrador = `activacion-borrador-${ordenId}`;

    const [catalogo, setCatalogo] = useState<Catalogo | null>(null);
    // Viene de una prueba de antena exitosa: la instalación es por antena.
    const [form, setForm] = useState<Formulario>(() => ({ ...VACIO, tipo_conexion: antenaProbada() ? 'radio' : '' }));
    const [contratos, setContratos] = useState<string[]>([]);
    const [ocupados, setOcupados] = useState<number[]>([]);
    const [activando, setActivando] = useState(false);
    const [resultado, setResultado] = useState<Resultado | null>(null);
    // Con prorrateo pendiente, se termina hasta decidir si lo paga ahora o después.
    const [prorrateoListo, setProrrateoListo] = useState(false);

    const cargarCatalogo = useCallback(async (zonaId?: string) => {
        const consulta = zonaId ? `?zona_id=${zonaId}` : '';
        const { data, fromCache } = await cachedRequest<Catalogo>(`activacion-${ordenId}${consulta}`, async () => (
            await client.get<Catalogo>(`/ordenes/${ordenId}/activacion${consulta}`)
        ).data);
        setCatalogo(data);
        return { data, fromCache };
    }, [ordenId]);

    useEffect(() => {
        if (esNueva || !ordenId) return;
        void (async () => {
            // Ya activado y sin terminar: la orden está cerrada en el servidor,
            // así que lo que se le explica al cliente sale del celular.
            const activado = await getCachedValue<Resultado>(claveResultado(ordenId)).catch(() => null);
            if (activado) {
                setResultado(activado);
                return;
            }
            try {
                const { data, fromCache } = await cargarCatalogo();
                const borrador = await getCachedValue<Formulario>(claveBorrador).catch(() => null);
                const onu = data.onus.find((o) => o.id === data.solicitud.onu_id);
                setForm({
                    ...VACIO,
                    nombre: data.solicitud.nombre || '',
                    telefono: data.solicitud.telefono || '',
                    direccion: data.solicitud.direccion || '',
                    zona_id: data.zona_id ? String(data.zona_id) : '',
                    plan_id: data.solicitud.plan_id ? String(data.solicitud.plan_id) : '',
                    plantilla_id: data.infraestructura?.plantilla_id ? String(data.infraestructura.plantilla_id) : '',
                    onu: onu?.identificador || '',
                    ...(borrador || {}),
                    // Viene de una prueba de antena exitosa: la conexión es por antena
                    // (salvo que el técnico ya la cambiara en su borrador).
                    tipo_conexion: borrador?.tipo_conexion || (antenaProbada() ? 'radio' : ''),
                });
                if (fromCache) toast('Sin internet: datos guardados en tu celular');
            } catch {
                toast.error('No hay datos de esta solicitud en el celular. Ábrela una vez con internet.');
                navigate('/tech/dashboard');
            }
            try {
                const { data } = await cachedRequest<{ apartados: { codigo: string }[] }>('contratos-apartados', async () => (
                    await client.get('/contratos/apartados')
                ).data);
                const codigos = Array.isArray(data?.apartados) ? data.apartados.map((c) => c.codigo) : [];
                setContratos(codigos);
                setForm((f) => ({ ...f, contrato_apartado: f.contrato_apartado || codigos[0] || '' }));
            } catch {
                setContratos([]);
            }
        })();
    }, [cargarCatalogo, claveBorrador, esNueva, navigate, ordenId]);

    useEffect(() => {
        if (!form.caja_nap_id) {
            setOcupados([]);
            return;
        }
        cachedRequest<{ puerto_nap?: number | string | null }[]>(`nap-${form.caja_nap_id}-detalles`, async () => (
            await client.get(`/infraestructura/naps/${form.caja_nap_id}/detalles`)
        ).data)
            .then(({ data }) => setOcupados(data.map((c) => Number(c.puerto_nap)).filter(Number.isFinite)))
            .catch(() => setOcupados([]));
    }, [form.caja_nap_id]);

    const infra = catalogo?.infraestructura;
    // El formulario pide solo lo del modo del MikroTik de la zona y lo de la
    // conexión: ONU y NAP en fibra, IP y MAC de la antena en radio.
    const modo = modoRouter(infra?.router?.modo);
    const esDhcp = modo === 'dhcp';
    // WISP = todo por antena; ISP de fibra = todo por ONU; híbrido (o sin elegir) = se escoge.
    const tipoRed = useBrand().brand.tipo_red;
    const conexionFija = tipoRed === 'wisp' ? 'radio' as const : tipoRed === 'fibra' ? 'fibra' as const : null;
    const conexion: 'fibra' | 'radio' = conexionFija || form.tipo_conexion || (infra && !infra.olt ? 'radio' : 'fibra');
    const esAntena = conexion === 'radio';
    // La antena ya probada con el asistente trae su MAC; la IP la da el pool.
    const probada = esAntena && esAppNativa() ? antenaProbada() : null;
    const macAntena = (probada?.mac || form.mac_address).trim();
    const nap = infra?.naps.find((n) => String(n.id) === form.caja_nap_id);
    const onuElegida = useMemo(
        () => catalogo?.onus.find((o) => normalizarSerie(o.identificador) === normalizarSerie(form.onu)),
        [catalogo, form.onu],
    );
    const [escribiendoOtro, setEscribiendoOtro] = useState(false);
    const modoContrato = contratos.includes(form.contrato_apartado) && !escribiendoOtro
        ? 'apartado'
        : escribiendoOtro || form.contrato_apartado ? OTRO : NUEVO;
    const elegirContrato = (valor: string) => {
        setEscribiendoOtro(valor === OTRO);
        cambiar({ contrato_apartado: valor === NUEVO || valor === OTRO ? '' : valor });
    };
    const cambiar = (cambios: Partial<Formulario>) => setForm((f) => ({ ...f, ...cambios }));
    // Un borrador guardado antes de existir el campo cuenta como instalación nueva.
    const mesesGratis = Math.min(Math.max(Number(form.meses_gratis ?? '1') || 0, 0), 12);

    const elegirZona = async (zonaId: string) => {
        cambiar({ zona_id: zonaId, plan_id: '', caja_nap_id: '', puerto_nap: '' });
        if (!zonaId) return;
        try {
            const { data } = await cargarCatalogo(zonaId);
            const plantilla = data.infraestructura?.plantilla_id;
            cambiar({ plantilla_id: plantilla ? String(plantilla) : '' });
        } catch {
            toast.error('Sin internet no se pueden cargar los datos de otra zona');
        }
    };

    const capturarGps = () => {
        if (!navigator.geolocation) {
            toast.error('Tu celular no tiene GPS');
            return;
        }
        const aviso = toast.loading('Obteniendo ubicación...');
        navigator.geolocation.getCurrentPosition(
            (pos) => {
                cambiar({ latitud: String(pos.coords.latitude), longitud: String(pos.coords.longitude) });
                toast.success('Ubicación lista', { id: aviso });
            },
            () => toast.error('Activa la ubicación del celular', { id: aviso }),
            { enableHighAccuracy: true, timeout: 15000 },
        );
    };

    const activar = async (e: FormEvent) => {
        e.preventDefault();
        if (!catalogo) return;
        if (!online) {
            await setCachedValue(claveBorrador, form);
            toast.success('Guardado en el celular. Para activar conéctate (por ejemplo a la red Zona del ISP).');
            return;
        }
        if (!form.zona_id || !form.plan_id) return toast.error('Elige la zona y el plan');
        if (!esAntena && infra?.olt && !onuElegida && normalizarSerie(form.onu).length < SERIE_MINIMA) {
            return toast.error('Escribe, escanea o elige el serial/MAC de la ONU instalada');
        }
        if (esAntena && !probada && !infra?.pool_antenas && !(form.ip_antena || '').trim()) return toast.error('Falta la IP de administración de la antena');
        if (!esAntena && form.caja_nap_id && !form.puerto_nap) return toast.error('Indica el puerto de la caja NAP');
        if (!form.latitud || !form.longitud) return toast.error('Falta capturar la ubicación GPS');
        if (esDhcp && !(esAntena ? macAntena : form.mac_address.trim())) {
            return toast.error(esAntena ? 'Falta la MAC de la WAN de la antena' : 'Falta la MAC que ve el MikroTik');
        }

        setActivando(true);
        try {
            // La versión más reciente: los avances guardados sin internet la cambian al sincronizar.
            const { data: fresco } = await cargarCatalogo(form.zona_id);
            const { data } = await client.post<Resultado>(`/ordenes/${catalogo.solicitud.id}/activar`, {
                version: fresco.solicitud.version,
                nombre: form.nombre.trim(),
                telefono: form.telefono.trim() || null,
                direccion: form.direccion.trim(),
                zona_id: Number(form.zona_id),
                plan_id: Number(form.plan_id),
                plantilla_id: form.plantilla_id ? Number(form.plantilla_id) : null,
                contrato_apartado: form.contrato_apartado.trim().toUpperCase() || null,
                onu_id: esAntena ? null : onuElegida?.id ?? null,
                onu_identificador: !esAntena && !onuElegida && form.onu.trim() ? form.onu.trim() : null,
                caja_nap_id: !esAntena && form.caja_nap_id ? Number(form.caja_nap_id) : null,
                puerto_nap: !esAntena && form.puerto_nap ? Number(form.puerto_nap) : null,
                latitud: Number(form.latitud),
                longitud: Number(form.longitud),
                mac_address: esDhcp || esAntena ? (esAntena ? macAntena : form.mac_address.trim()) || null : null,
                meses_gratis: mesesGratis,
                tipo_conexion: conexion,
                ip_antena: esAntena ? (form.ip_antena || '').trim() : null,
            });
            toast.success('¡Cliente activado!');
            await setCachedValue(claveBorrador, null);
            if (ordenId) await guardarActivacion(ordenId, data).catch(() => undefined);
            guardarAntenaDeOrden(data);
            setResultado(data);
            // Antena ya probada en este celular: se le ponen los datos del cliente solos.
            if (data.tipo_conexion === 'radio' && data.antena?.plantilla && data.orden_id && esAppNativa() && antenaProbada()) {
                navigate(`/tech/antena?orden=${data.orden_id}&auto=1`);
            }
        } catch (error) {
            toast.error(apiErrorMessage(error, 'No se pudo activar'), { duration: 8000 });
            // Si el cliente quedó creado pero el MikroTik falló, el reintento lo reutiliza.
            void cargarCatalogo(form.zona_id).catch(() => undefined);
        } finally {
            setActivando(false);
        }
    };

    const copiar = (texto?: string | null) => {
        if (!texto) return;
        void navigator.clipboard?.writeText(texto);
        toast.success('Copiado');
    };

    const encabezado = (titulo: string, subtitulo?: string | null) => (
        <div className="sticky top-0 z-20 flex items-center gap-3 border-b border-slate-200 bg-white/95 px-4 pb-3 pt-[calc(0.75rem+env(safe-area-inset-top))] backdrop-blur-xl dark:border-slate-800 dark:bg-[#11151f]/95">
            <button type="button" aria-label="Volver" onClick={() => navigate('/tech/dashboard')} className="-ml-1 rounded-xl p-2 text-slate-500 transition hover:bg-slate-100 active:scale-90 dark:text-slate-400 dark:hover:bg-slate-800">
                <ArrowLeftIcon className="h-5 w-5" />
            </button>
            <div className="min-w-0">
                <p className="text-[11px] font-semibold text-slate-500">{titulo}</p>
                {subtitulo && <p className="truncate text-base font-bold text-slate-900 dark:text-white">{subtitulo}</p>}
            </div>
        </div>
    );

    if (esNueva) {
        return (
            <div className="min-h-screen bg-slate-50 pb-16 text-slate-900 dark:bg-slate-950 dark:text-white">
                {encabezado('Nueva instalación')}
                <div className="mx-auto max-w-lg p-4"><NuevaSolicitud /></div>
            </div>
        );
    }

    const terminar = async () => {
        if (ordenId) await terminarActivacion(ordenId).catch(() => undefined);
        navigate('/tech/dashboard');
    };

    if (resultado) {
        const filas: [string, string | null | undefined][] = [
            ['Contrato', resultado.contrato],
            ...(resultado.modo !== 'pppoe' ? [] : [
                ['Usuario PPPoE', resultado.usuario_pppoe] as [string, string | null | undefined],
                ['Contraseña PPPoE', resultado.password_pppoe] as [string, string | null | undefined],
            ]),
            [resultado.modo === 'estatica' ? 'IP fija (ponla en su equipo)' : 'IP', resultado.ip],
            ...(resultado.tipo_conexion === 'radio'
                ? [['IP de la antena', resultado.ip_antena] as [string, string | null | undefined]]
                : [['ONU', resultado.onu] as [string, string | null | undefined]]),
            ...(resultado.wifi ? [
                ['Red WiFi', resultado.wifi.red] as [string, string | null | undefined],
                ['Contraseña WiFi', resultado.wifi.clave] as [string, string | null | undefined],
            ] : []),
        ];
        return (
            <div className="min-h-screen bg-slate-50 pb-16 text-slate-900 dark:bg-slate-950 dark:text-white">
                {encabezado('Cliente activado', resultado.nombre)}
                <div className="mx-auto max-w-lg space-y-4 p-4">
                    <div className="flex items-center gap-3 rounded-2xl border border-emerald-200 bg-emerald-50 p-4 dark:border-emerald-500/20 dark:bg-emerald-500/10">
                        <CheckCircleIcon className="h-10 w-10 shrink-0 text-emerald-600" />
                        <div>
                            <p className="font-bold text-emerald-700 dark:text-emerald-400">
                                {resultado.tipo_conexion === 'radio' ? 'Servicio activo' : 'Servicio activo y orden cerrada'}
                            </p>
                            <p className="text-xs text-emerald-700/80 dark:text-emerald-300/80">
                                {resultado.wifi?.automatica
                                    ? 'Abajo ves cuando la ONU quede configurada con su PPPoE y su WiFi.'
                                    : resultado.tipo_conexion === 'radio'
                                        ? (antenaLista(resultado.orden_id)
                                            ? 'Pon en el módem del cliente el WiFi de abajo.'
                                            : 'Ahora configura la antena con el asistente (abajo).')
                                        : 'Configura la ONU del cliente con estos datos.'}
                            </p>
                        </div>
                    </div>
                    {resultado.wifi?.automatica && resultado.cliente_id ? <EstadoOnuNueva clienteId={resultado.cliente_id} /> : null}
                    {resultado.tipo_conexion === 'radio' && !antenaLista(resultado.orden_id) && (
                        resultado.antena?.aviso
                            ? <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-800 dark:bg-amber-500/10 dark:text-amber-200">Antena: {resultado.antena.aviso}</p>
                            : esAppNativa() && resultado.orden_id
                                ? (
                                    <Link to={`/tech/antena?orden=${resultado.orden_id}`} className="flex h-12 items-center justify-center gap-2 rounded-xl bg-violet-600 text-sm font-bold text-white">
                                        📡 Aplicar datos del cliente a la antena
                                    </Link>
                                )
                                : <p className="rounded-xl bg-slate-50 p-3 text-sm text-slate-600 dark:bg-slate-800/60 dark:text-slate-300">Configura la antena con la app de Android (FdezNet Técnico).</p>
                    )}
                    <div className={tarjeta}>
                        {filas.map(([nombre, valor]) => (
                            <div key={nombre} className="flex items-center justify-between gap-3 border-b border-slate-100 pb-3 last:border-0 last:pb-0 dark:border-slate-800">
                                <div className="min-w-0">
                                    <p className={etiqueta}>{nombre}</p>
                                    <p className="break-all font-mono text-base font-bold">{valor || '—'}</p>
                                </div>
                                {valor && (
                                    <button type="button" aria-label={`Copiar ${nombre}`} onClick={() => copiar(valor)} className={`${BOTON_SECUNDARIO} w-10 px-0`}>
                                        <ClipboardDocumentIcon className="h-5 w-5" />
                                    </button>
                                )}
                            </div>
                        ))}
                    </div>
                    {resultado.cobro && (
                        <ResumenCobro
                            cobro={resultado.cobro}
                            titulo={resultado.nombre}
                            subtitulo={`Plan ${resultado.plan} · contrato ${resultado.contrato}`}
                            archivo={`cobro-${resultado.contrato}`}
                        />
                    )}
                    {resultado.cobro?.prorrateo && ordenId && online && (
                        <ProrrateoInstalacion ordenId={Number(ordenId)} onDecidido={setProrrateoListo} />
                    )}
                    <p className="px-1 text-center text-xs text-slate-500">
                        Estos datos se quedan en tu celular aunque se cierre la app. Desde tu agenda vuelves a abrirlos.
                    </p>
                    {(() => {
                        const esperando = Boolean(resultado.cobro?.prorrateo && ordenId && online && !prorrateoListo);
                        return (
                            <>
                                {esperando && <p className="px-1 text-center text-xs font-semibold text-amber-700 dark:text-amber-300">Antes de terminar, elige cómo paga el prorrateo.</p>}
                                <button type="button" disabled={esperando} onClick={() => void terminar()} className={`${BOTON_PRIMARIO} h-12 disabled:opacity-50`}>
                                    Terminar instalación
                                </button>
                            </>
                        );
                    })()}
                </div>
            </div>
        );
    }

    if (!catalogo) {
        return <div className="flex min-h-screen items-center justify-center bg-slate-50 text-sm text-slate-500 dark:bg-slate-950">Cargando solicitud...</div>;
    }

    const capacidad = nap?.capacidad || 16;
    return (
        <div className="min-h-screen bg-slate-50 pb-28 text-slate-900 dark:bg-slate-950 dark:text-white">
            {encabezado('Activar instalación', form.nombre || `Solicitud #${catalogo.solicitud.id}`)}
            {activando && <PantallaActivando esAntena={esAntena} conOlt={Boolean(infra?.olt)} />}
            <form onSubmit={activar} className="mx-auto max-w-lg space-y-4 p-4">
                {catalogo.solicitud.cliente_id && (
                    <p className="rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs font-semibold text-amber-800 dark:border-amber-500/20 dark:bg-amber-500/10 dark:text-amber-300">
                        Un intento anterior ya registró al cliente (contrato {catalogo.solicitud.contrato}). Corrige lo necesario y vuelve a activar.
                    </p>
                )}
                <div className={tarjeta}>
                    <label className="block"><span className={etiqueta}>Nombre del titular</span>
                        <input required minLength={2} value={form.nombre} onChange={(e) => cambiar({ nombre: e.target.value })} className={campo} /></label>
                    <label className="block"><span className={etiqueta}>Teléfono</span>
                        <input inputMode="tel" value={form.telefono} onChange={(e) => cambiar({ telefono: e.target.value })} className={campo} /></label>
                    <label className="block"><span className={etiqueta}>Dirección</span>
                        <input required minLength={5} value={form.direccion} onChange={(e) => cambiar({ direccion: e.target.value })} className={campo} /></label>
                </div>

                <div className={tarjeta}>
                    <label className="block"><span className={etiqueta}>Zona</span>
                        <select required value={form.zona_id} onChange={(e) => void elegirZona(e.target.value)} className={campo}>
                            <option value="">Elige la zona</option>
                            {catalogo.zonas.map((z) => <option key={z.id} value={z.id}>{z.nombre}</option>)}
                        </select></label>
                    {infra && (
                        <p className="text-xs text-slate-500">
                            MikroTik: {infra.router?.nombre || 'sin configurar'} · OLT: {infra.olt?.nombre || 'sin OLT'} · Red: {infra.red?.cidr || 'sin red'}
                        </p>
                    )}
                    <label className="block"><span className={etiqueta}>Plan</span>
                        <select required value={form.plan_id} onChange={(e) => cambiar({ plan_id: e.target.value })} className={campo}>
                            <option value="">Elige el plan</option>
                            {(infra?.planes || []).map((p) => <option key={p.id} value={p.id}>{p.nombre} · ${p.precio}</option>)}
                        </select></label>
                    <label className="block"><span className={etiqueta}>Cobro</span>
                        <select value={form.plantilla_id} onChange={(e) => cambiar({ plantilla_id: e.target.value })} className={campo}>
                            <option value="">Sin plantilla</option>
                            {catalogo.plantillas.map((p) => (
                                <option key={p.id} value={p.id}>{p.nombre}{String(p.id) === String(infra?.plantilla_id) ? ' (de la zona)' : ''}</option>
                            ))}
                        </select></label>
                    <div>
                        <span className={etiqueta}>¿Qué tipo de alta es?</span>
                        <div className="grid grid-cols-2 gap-2">
                            {([
                                ['1', 'Instalación nueva', '1 mes gratis'],
                                ['0', 'Cambio de compañía', 'Paga desde hoy'],
                            ] as const).map(([valor, titulo, detalle]) => {
                                const activo = String(mesesGratis > 0 ? '1' : '0') === valor;
                                return (
                                    <button
                                        key={valor}
                                        type="button"
                                        aria-pressed={activo}
                                        onClick={() => cambiar({ meses_gratis: valor })}
                                        className={`rounded-xl border px-3 py-2.5 text-left transition ${activo
                                            ? 'border-blue-500 bg-blue-50 ring-1 ring-blue-500 dark:bg-blue-500/10'
                                            : 'border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-950'}`}
                                    >
                                        <span className="block text-xs font-bold text-slate-800 dark:text-slate-100">{titulo}</span>
                                        <span className={`block text-[11px] ${activo ? 'font-semibold text-blue-700 dark:text-blue-300' : 'text-slate-500'}`}>{detalle}</span>
                                    </button>
                                );
                            })}
                        </div>
                    </div>
                </div>

                <div className={tarjeta}>
                    {!catalogo.solicitud.cliente_id && (
                        <div>
                            <label className="block"><span className={etiqueta}>Contrato escrito en el conector</span>
                                <select
                                    value={modoContrato === 'apartado' ? form.contrato_apartado : modoContrato}
                                    onChange={(e) => elegirContrato(e.target.value)}
                                    className={`${campo} font-mono`}
                                >
                                    {contratos.map((c, i) => <option key={c} value={c}>{c}{i === 0 ? ' · siguiente' : ''}</option>)}
                                    <option value={NUEVO}>Que el sistema genere uno</option>
                                    <option value={OTRO}>Escribir otro contrato apartado</option>
                                </select>
                            </label>
                            {modoContrato === OTRO && (
                                <input
                                    aria-label="Contrato apartado"
                                    value={form.contrato_apartado}
                                    onChange={(e) => cambiar({ contrato_apartado: e.target.value.toUpperCase() })}
                                    placeholder="Ej. A7F2"
                                    className={`${campo} mt-2 font-mono uppercase`}
                                />
                            )}
                            {contratos.length === 0 && modoContrato === NUEVO && (
                                <p className="mt-1 text-xs text-slate-500">No tienes contratos apartados guardados; se generará uno al activar.</p>
                            )}
                        </div>
                    )}
                    {!conexionFija && <div>
                        <span className={etiqueta}>Conexión</span>
                        <div className="grid grid-cols-2 gap-2">
                            {([['fibra', 'Fibra (ONU)'], ['radio', 'Antena']] as const).map(([valor, nombre]) => (
                                <button key={valor} type="button" onClick={() => cambiar({ tipo_conexion: valor })}
                                    className={`h-11 rounded-xl text-sm font-bold ${conexion === valor ? 'bg-blue-600 text-white' : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-200'}`}>
                                    {nombre}
                                </button>
                            ))}
                        </div>
                    </div>}
                    {modo === 'estatica' && (
                        <p className="rounded-xl bg-blue-50 p-3 text-xs font-medium text-blue-800 dark:bg-blue-500/10 dark:text-blue-300">
                            IP fija: al activar te digo qué IP ponerle {esAntena ? 'a la antena' : 'al equipo'}. No lleva usuario PPPoE.
                        </p>
                    )}
                    {esAntena && !probada && (
                        <label className="block"><span className={etiqueta}>IP de administración de la antena{infra?.pool_antenas ? ' (opcional)' : ''}</span>
                            <input value={form.ip_antena || ''} onChange={(e) => cambiar({ ip_antena: e.target.value })} placeholder={infra?.pool_antenas ? 'Automática del pool' : '192.168.1.20'} inputMode="decimal" className={`${campo} font-mono`} />
                            {infra?.pool_antenas && (
                                <span className="mt-1 block text-xs text-slate-500 dark:text-slate-400">
                                    Déjala vacía: al activar el sistema da la siguiente libre de {infra.pool_antenas.cidr || infra.pool_antenas.nombre}.
                                </span>
                            )}
                        </label>
                    )}
                    {esAntena && esAppNativa() && (() => {
                        return (
                            <div className="flex flex-col gap-2">
                                {probada && (
                                    <p className="rounded-xl bg-emerald-50 p-3 text-xs font-semibold text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-200">
                                        ✓ Antena probada: {probada.ssid} · {probada.senal} dBm · {probada.calidad}
                                        <span className="mt-1 block font-mono font-normal">MAC {probada.mac || '—'} · IP de administración: la da el sistema al activar</span>
                                    </p>
                                )}
                                <Link to={`/tech/antena${ordenId ? `?orden=${ordenId}` : ''}`} className="block rounded-xl border border-violet-200 bg-violet-50 p-3 text-sm font-semibold text-violet-700 dark:border-violet-500/30 dark:bg-violet-500/10 dark:text-violet-300">
                                    📡 {probada ? 'Volver a probar la antena' : 'Instalar y probar la antena (antes de activar)'}
                                </Link>
                            </div>
                        );
                    })()}
                    {esAntena && !probada && (
                        <label className="block"><span className={etiqueta}>MAC de la WAN de la antena{esDhcp ? '' : ' (opcional)'}</span>
                            <input value={form.mac_address} onChange={(e) => cambiar({ mac_address: e.target.value })} placeholder="AA:BB:CC:DD:EE:FF" className={`${campo} font-mono uppercase`} /></label>
                    )}
                    {!esAntena && infra?.olt && (
                        <SelectorOnu
                            onus={catalogo.onus}
                            valor={form.onu}
                            elegida={onuElegida}
                            onCambiar={(onu) => cambiar({ onu })}
                        />
                    )}
                    {esDhcp && !esAntena && (
                        <label className="block"><span className={etiqueta}>MAC WAN/CPE que ve el MikroTik</span>
                            <input value={form.mac_address} onChange={(e) => cambiar({ mac_address: e.target.value })} placeholder="AA:BB:CC:DD:EE:FF" className={`${campo} font-mono uppercase`} /></label>
                    )}
                    <button type="button" onClick={capturarGps} className={`${BOTON_SECUNDARIO} h-11 w-full ${form.latitud ? 'border-emerald-300 bg-emerald-50 text-emerald-700 dark:border-emerald-500/30 dark:bg-emerald-500/10 dark:text-emerald-300' : ''}`}>
                        <MapPinIcon className="h-5 w-5" /> {form.latitud ? 'Ubicación capturada' : 'Capturar ubicación GPS'}
                    </button>
                    {!esAntena && <>
                    <div className="grid grid-cols-2 gap-3">
                        <label className="block"><span className={etiqueta}>Caja NAP</span>
                            <select value={form.caja_nap_id} onChange={(e) => cambiar({ caja_nap_id: e.target.value, puerto_nap: '' })} className={campo}>
                                <option value="">Sin caja</option>
                                {(infra?.naps || []).map((n) => <option key={n.id} value={n.id}>{n.nombre}</option>)}
                            </select></label>
                        <label className="block"><span className={etiqueta}>Puerto</span>
                            <select value={form.puerto_nap} disabled={!form.caja_nap_id} onChange={(e) => cambiar({ puerto_nap: e.target.value })} className={campo}>
                                <option value="">—</option>
                                {Array.from({ length: capacidad }, (_, i) => i + 1).map((p) => (
                                    <option key={p} value={p} disabled={ocupados.includes(p)}>{p}{ocupados.includes(p) ? ' (ocupado)' : ''}</option>
                                ))}
                            </select></label>
                    </div>
                    <SugerenciaNap
                        latitud={form.latitud}
                        longitud={form.longitud}
                        zonaId={form.zona_id}
                        permitidas={(infra?.naps || []).map((n) => n.id)}
                        elegidaId={form.caja_nap_id}
                        onElegir={(id) => cambiar({ caja_nap_id: String(id), puerto_nap: '' })}
                    />
                    </>}
                </div>

                <div className="fixed inset-x-0 bottom-0 border-t border-slate-200 bg-white/95 p-4 pb-[calc(1rem+env(safe-area-inset-bottom))] backdrop-blur-xl dark:border-slate-800 dark:bg-[#11151f]/95">
                    <button disabled={activando} className={`${BOTON_EXITO} mx-auto h-12 max-w-lg`}>
                        {activando ? 'Activando...' : online ? 'Activar cliente' : 'Guardar (sin internet)'}
                    </button>
                </div>
            </form>
        </div>
    );
}

/** Mientras se activa: pantalla completa para que el técnico sepa que sigue trabajando. */
function PantallaActivando({ esAntena, conOlt }: { esAntena: boolean; conOlt: boolean }) {
    const [segundos, setSegundos] = useState(0);
    useEffect(() => {
        const inicio = Date.now();
        const timer = window.setInterval(() => setSegundos(Math.floor((Date.now() - inicio) / 1000)), 1000);
        return () => window.clearInterval(timer);
    }, []);
    const pasos = [
        'Guardando al cliente y su contrato',
        'Dándolo de alta en el MikroTik',
        ...(!esAntena && conOlt ? ['Autorizando la ONU en la OLT'] : []),
        'Generando su cobro',
    ];
    return (
        <div role="alertdialog" aria-modal="true" aria-label="Activando cliente" className="fixed inset-0 z-[300] flex items-center justify-center bg-slate-950/70 p-6 backdrop-blur-sm">
            <div className="w-full max-w-sm rounded-3xl bg-white p-6 text-center shadow-2xl dark:bg-slate-900">
                <ArrowPathIcon className="mx-auto h-12 w-12 animate-spin text-blue-600" />
                <p className="mt-4 text-lg font-bold text-slate-900 dark:text-white">Autorizando al cliente…</p>
                <p className="mt-1 text-sm text-slate-500 dark:text-slate-400">
                    No cierres ni recargues la app. Puede tardar hasta un minuto.
                </p>
                <ul className="mt-4 space-y-1.5 text-left text-sm text-slate-600 dark:text-slate-300">
                    {pasos.map((paso) => (
                        <li key={paso} className="flex items-center gap-2">
                            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-blue-500" />{paso}
                        </li>
                    ))}
                </ul>
                <p className="mt-4 text-xs font-semibold tabular-nums text-slate-400">{segundos} s</p>
            </div>
        </div>
    );
}

/** Lo que el asistente de antena necesita sin internet (en la casa del cliente). */
function guardarAntenaDeOrden(data: Resultado) {
    if (data.tipo_conexion !== 'radio' || !data.antena?.plantilla || !data.orden_id) return;
    localStorage.setItem(`antena-orden:${data.orden_id}`, JSON.stringify({
        nombre: data.nombre, contrato: data.contrato, usuario_pppoe: data.usuario_pppoe,
        password_pppoe: data.password_pppoe, plantilla: data.antena.plantilla,
    }));
}

/** La antena que el asistente ya probó con el PPPoE de instalación (ver TechAntena). */
function antenaProbada(): { ssid?: string; senal?: number | null; calidad?: string; mac?: string } | null {
    try {
        return JSON.parse(localStorage.getItem('antena-instalada') || 'null');
    } catch {
        return null;
    }
}

/** El asistente ya dejó la antena con los datos del cliente (ver TechAntena). */
function antenaLista(ordenId?: number | null): boolean {
    return Boolean(ordenId && localStorage.getItem(`antena-lista:${ordenId}`));
}
