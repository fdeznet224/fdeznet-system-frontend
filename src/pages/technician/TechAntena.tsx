import RevisionAntena from './RevisionAntena';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
    ArrowLeftIcon, ArrowPathIcon, CheckCircleIcon, EyeIcon, EyeSlashIcon, LockClosedIcon, WifiIcon,
} from '@heroicons/react/24/outline';
import {
    Antena, CLAVE_DE_FABRICA, IP_DE_FABRICA, USUARIO_DE_FABRICA, buscarAntena, calidadSenal, descubrirAntenas, esAppNativa,
    detenerPitido, guardarSectoresDelSistema, infoDeSector, iniciarPitido, sectoresGuardados,
    SECTOR_CASI_LLENO, SECTOR_SATURADO, veredictoInstalacion, type EquipoDescubierto, type EstadoAntena, type InfoSector, type PlantillaAntena,
    type PlantillaInstalacion, type Sector,
} from '@/native/airos';
import client from '@/api/axios';
import { BOTON_EXITO, BOTON_PRIMARIO, BOTON_SECUNDARIO, CAMPO, ETIQUETA_CAMPO, PILDORA, TARJETA } from '@/components/ui/estilo';

type Paso = 'conectar' | 'red' | 'alinear' | 'probar' | 'lista' | 'configurar' | 'terminada' | 'revisar';
const PASOS_INSTALACION: Array<[Paso, string]> = [['conectar', 'Conectar'], ['red', 'Red WiFi'], ['alinear', 'Alinear'], ['probar', 'Probar'], ['lista', 'Lista']];
const PASOS_CLIENTE: Array<[Paso, string]> = [['conectar', 'Conectar'], ['configurar', 'Cliente'], ['terminada', 'Terminar']];
const LECTURA_MS = 1500;
const IP_INSTALADA = '192.168.20.1';
const claveOrden = (orden: string) => `antena-orden:${orden}`;
const claveGuardada = (ssid: string) => localStorage.getItem(`clave-sector:${ssid}`) || '';
/** La antena que ya se probó con el PPPoE de instalación (para darla al cliente al activarlo). */
export const CLAVE_ANTENA_INSTALADA = 'antena-instalada';
const CLAVE_PLANTILLA_INSTALACION = 'antena-plantilla-instalacion';

interface DatosOrden {
    nombre: string;
    contrato: string;
    usuario_pppoe: string;
    password_pppoe: string;
    plantilla: PlantillaAntena;
}

interface EstadoConexion {
    pppoe: { conectado: boolean; ip?: string | null };
    antena: { responde?: boolean | null } | null;
    ip_antena: string | null;
}

export interface AntenaInstalada {
    mac?: string;
    modelo?: string;
    ssid?: string;
    frecuencia?: string;
    senal?: number | null;
    ccq?: number | null;
    capacidad?: number | null;
    distanciaM?: number | null;
    calidad?: string;
    en: string;
}

/** Errores técnicos (Java, red) → un mensaje claro para el técnico. */
function esErrorDeRed(e: unknown): boolean {
    const t = e instanceof Error ? e.message : String(e ?? '');
    return /Socket|Timeout|timed out|failed to connect|Connection|ECONN|refused|unreachable|reset|EOF|Unable to resolve/i.test(t);
}

function mensajeAmigable(e: unknown, alterno: string): string {
    if (esErrorDeRed(e)) return 'La antena no responde por ahora (puede estar reiniciando su red). Espera unos segundos y vuelve a intentar.';
    const t = e instanceof Error ? e.message : '';
    return t && !/[A-Z][a-z]+Exception|\bat\b .*\(/.test(t) ? t : alterno;
}

function leerJson<T>(clave: string): T | null {
    try {
        return JSON.parse(localStorage.getItem(clave) || 'null') as T | null;
    } catch {
        return null;
    }
}

/**
 * Asistente de antena, como la ONU de fibra: primero se instala y se prueba con
 * el PPPoE de instalación (Conectar → Red WiFi → Alinear → Probar), luego se
 * activa la orden y la antena recibe los datos del cliente (Conectar →
 * Cliente → Terminar). Lo local (antena ↔ celular) funciona sin internet.
 */
export default function TechAntena() {
    const navigate = useNavigate();
    const [params] = useSearchParams();
    const ordenId = params.get('orden');
    // Recién activada la orden: entrar y poner los datos del cliente sin que el técnico toque nada.
    const automatico = params.get('auto') === '1';
    const [instalada, setInstalada] = useState<AntenaInstalada | null>(() => leerJson<AntenaInstalada>(CLAVE_ANTENA_INSTALADA));
    const [instalacion, setInstalacion] = useState<PlantillaInstalacion | null>(() => leerJson<PlantillaInstalacion>(CLAVE_PLANTILLA_INSTALACION));
    const instalacionRef = useRef(instalacion);
    useEffect(() => { instalacionRef.current = instalacion; }, [instalacion]);
    const [orden, setOrden] = useState<DatosOrden | null>(() => (ordenId ? leerJson<DatosOrden>(claveOrden(ordenId)) : null));
    const [ordenError, setOrdenError] = useState<string | null>(null);
    // Orden ya activada y antena ya probada: toca ponerle los datos del cliente.
    const etapa: 'instalacion' | 'cliente' = ordenId && orden && instalada ? 'cliente' : 'instalacion';
    const [conocidos, setConocidos] = useState<InfoSector[]>(() => sectoresGuardados());
    const [pitido, setPitido] = useState(false);
    const [paso, setPaso] = useState<Paso>('conectar');
    const [ip, setIp] = useState(IP_DE_FABRICA);
    const [usuario, setUsuario] = useState(USUARIO_DE_FABRICA);
    const [clave, setClave] = useState(CLAVE_DE_FABRICA);
    const [pedirClave, setPedirClave] = useState(false);
    const [ocupado, setOcupado] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [estado, setEstado] = useState<EstadoAntena | null>(null);
    const [fallos, setFallos] = useState(0);
    const sinRespuesta = fallos > 0;
    const [ayuda, setAyuda] = useState<string | null>(null);
    const [sectores, setSectores] = useState<Sector[] | null>(null);
    const [elegido, setElegido] = useState<Sector | null>(null);
    const [claveWifi, setClaveWifi] = useState('');
    const [verClave, setVerClave] = useState(false);
    const [medicion, setMedicion] = useState<EstadoAntena | null>(null);
    const [aplicada, setAplicada] = useState(false);
    const [sesionInstalacion, setSesionInstalacion] = useState<{ router?: string; ip?: string } | null>(null);
    const [conexion, setConexion] = useState<EstadoConexion | null>(null);
    const [registro, setRegistro] = useState<string | null>(null);
    const antena = useRef<Antena | null>(null);
    const aplicando = useRef(false);

    // Con internet (antes de llegar al cliente) se traen y guardan: la plantilla
    // de instalación, los datos del cliente de la orden y los clientes por sector.
    useEffect(() => {
        client.get<PlantillaInstalacion>('/red-inalambrica/antena/instalacion')
            .then(({ data }) => { localStorage.setItem(CLAVE_PLANTILLA_INSTALACION, JSON.stringify(data)); setInstalacion(data); })
            .catch(() => undefined);
        client.get('/red-inalambrica/arbol').then(({ data }) => setConocidos(guardarSectoresDelSistema(data))).catch(() => undefined);
    }, []);
    useEffect(() => {
        if (!ordenId) return;
        client.get<DatosOrden>(`/ordenes/${ordenId}/antena`)
            .then(({ data }) => { localStorage.setItem(claveOrden(ordenId), JSON.stringify(data)); setOrden(data); setOrdenError(null); })
            .catch((e) => {
                const detalle = (e as { response?: { data?: { detail?: string } } })?.response?.data?.detail;
                if (detalle) setOrdenError(detalle);
            });
    }, [ordenId]);

    // Probar: el sistema busca la sesión del PPPoE de instalación con la MAC de esta antena.
    useEffect(() => {
        const mac = medicion?.mac;
        if (paso !== 'probar' || !aplicada || !mac) return;
        let vivo = true;
        const revisar = async () => {
            try {
                const { data } = await client.get<{ conectado: boolean; sesion: { router?: string; ip?: string } | null }>(
                    '/red-inalambrica/antena/instalacion/estado', { params: { mac } });
                if (vivo && data.conectado) setSesionInstalacion(data.sesion || {});
            } catch {
                /* sin internet todavía */
            }
        };
        void revisar();
        const id = window.setInterval(() => void revisar(), 5000);
        return () => { vivo = false; window.clearInterval(id); };
    }, [paso, aplicada, medicion]);

    // Cliente: se espera su PPPoE y que la antena responda en su IP de administración.
    useEffect(() => {
        if (paso !== 'configurar' || !aplicada || !ordenId) return;
        let vivo = true;
        const revisar = async () => {
            try {
                const { data } = await client.get<EstadoConexion>(`/ordenes/${ordenId}/antena/estado`);
                if (vivo) setConexion(data);
            } catch {
                /* sin internet todavía */
            }
        };
        void revisar();
        const id = window.setInterval(() => void revisar(), 6000);
        return () => { vivo = false; window.clearInterval(id); };
    }, [paso, aplicada, ordenId]);

    // El pitido se apaga al salir de Alinear o de la pantalla.
    useEffect(() => {
        if (paso !== 'alinear' && pitido) {
            void detenerPitido();
            setPitido(false);
        }
    }, [paso, pitido]);
    useEffect(() => () => { void detenerPitido(); }, []);

    const cambiarPitido = async () => {
        if (!antena.current) return;
        if (pitido) {
            await detenerPitido();
            setPitido(false);
        } else {
            await iniciarPitido(antena.current);
            setPitido(true);
        }
    };

    const escanear = useCallback(async () => {
        if (!antena.current) return;
        setOcupado('Buscando redes WiFi');
        setError(null);
        try {
            setSectores(await antena.current.escanear());
        } catch {
            setError('La antena no pudo escanear. Intenta otra vez.');
        } finally {
            setOcupado(null);
        }
    }, []);

    const irARed = useCallback(() => {
        setPaso('red');
        setElegido(null);
        setSectores(null);
        void escanear();
    }, [escanear]);

    const seguirDespuesDeEntrar = async () => {
        if (!antena.current) return;
        const actual = await antena.current.estado();
        setEstado(actual);
        setAplicada(false);
        if (etapa === 'cliente') {
            setPaso('configurar');
            return;
        }
        // Una antena en modo router ya es de un cliente: se abre su revisión.
        const instalada = await antena.current.diagnostico().then((d) => d.modoRed === 'router').catch(() => false);
        setRevisando(instalada);
        if (instalada) setPaso('revisar');
        else if (actual.enlazada) setPaso('alinear');
        else irARed();
    };

    /** Entra con usuario y clave; con `seguir` pasa al siguiente paso. */
    const entrar = async (u = usuario, c = clave, seguir = true) => {
        if (!antena.current) return false;
        setOcupado('Entrando a la antena');
        setError(null);
        try {
            await antena.current.entrar(u, c);
            setOcupado(null);
            if (seguir) await seguirDespuesDeEntrar();
            return true;
        } catch (e) {
            setOcupado(null);
            if (seguir) setError(mensajeAmigable(e, 'No se pudo entrar'));
            return false;
        }
    };

    // Antena ya instalada abierta desde el radar: se revisa, no se instala.
    const [revisando, setRevisando] = useState(false);
    const buscando = useRef(false);
    const [radar, setRadar] = useState<EquipoDescubierto[] | null>(null);
    useEffect(() => {
        if (paso !== 'conectar' || pedirClave) return;
        let vivo = true;
        const barrer = async () => {
            const encontrados = await descubrirAntenas(2000);
            if (vivo) setRadar(encontrados);
        };
        void barrer();
        const id = window.setInterval(() => void barrer(), 6000);
        return () => { vivo = false; window.clearInterval(id); };
    }, [paso, pedirClave]);
    const buscar = async (ipElegida?: string) => {
        if (buscando.current) return;
        buscando.current = true;
        setAyuda(null);
        const lenta = window.setTimeout(() => setAyuda('¿Tarda? Apaga los datos móviles del celular y deja solo el WiFi del módem.'), 8000);
        try {
            await buscarAntenaYEntrar(ipElegida);
        } finally {
            window.clearTimeout(lenta);
            setAyuda(null);
            buscando.current = false;
        }
    };

    const buscarAntenaYEntrar = async (ipElegida?: string) => {
        setOcupado(ipElegida ? `Abriendo la antena ${ipElegida}` : 'Buscando la antena');
        setError(null);
        // Primero el descubrimiento de Ubiquiti (la antena contesta con la IP que
        // tenga: DHCP del módem, 192.168.1.20 de fábrica o 192.168.20.1 ya probada);
        // si nada contesta, las IP conocidas.
        const descubiertas = ipElegida ? [] : await descubrirAntenas();
        const macBuscada = (etapa === 'cliente' ? instalada?.mac : '')?.toUpperCase();
        descubiertas.sort((a, b) => Number(b.mac?.toUpperCase() === macBuscada) - Number(a.mac?.toUpperCase() === macBuscada));
        const fijas = etapa === 'cliente' ? [IP_INSTALADA, ip.trim()] : [ip.trim(), IP_INSTALADA];
        const opciones = ipElegida ? [ipElegida] : [...descubiertas.map((d) => d.ip), ...fijas];
        let encontrada: Antena | null = null;
        for (const candidata of [...new Set(opciones)]) {
            encontrada = await buscarAntena(candidata).catch(() => null);
            if (encontrada) break;
        }
        if (!encontrada) {
            setOcupado(null);
            setError(etapa === 'cliente'
                ? `No encontré la antena en ${IP_INSTALADA}. Revisa que su cable esté en el WAN del módem y el celular en el WiFi del módem.`
                : ipElegida ? `La antena ${ipElegida} no contestó. Revisa la IP o elígela del radar.`
                    : `No encontré la antena. Revisa que el celular esté en el WiFi del módem y la antena conectada al módem.`);
            return;
        }
        antena.current = encontrada;
        const acceso = instalacion?.acceso;
        // Primero con el usuario de la empresa (antena ya nuestra); si no, la de fábrica.
        if (acceso && await entrar(acceso.usuario, acceso.clave, false)) {
            await seguirDespuesDeEntrar();
            return;
        }
        if (await entrar(USUARIO_DE_FABRICA, CLAVE_DE_FABRICA, false)) {
            if (acceso) {
                // De fábrica: se le pone el usuario de la empresa antes de configurar nada.
                setOcupado('Agregando el usuario de la empresa a la antena');
                try {
                    await encontrada.ponerUsuario(acceso.usuario, acceso.clave, acceso.clave_hash);
                } catch (e) {
                    setOcupado(null);
                    setError(mensajeAmigable(e, 'No se pudo poner el usuario de la empresa'));
                    return;
                }
                setOcupado(null);
            }
            await seguirDespuesDeEntrar();
            return;
        }
        setError(null);
        setPedirClave(true);
    };

    // Lectura continua: en Alinear son los datos en vivo; en los demás pasos,
    // el indicador de si la antena responde (en línea / reconectando).
    // Tras aplicar la configuración de instalación o del cliente la antena pasa a
    // modo router y cambia de dirección (192.168.20.1 por el lado del módem): si
    // deja de contestar, se busca ahí y se vuelve a entrar sola.
    const reconectando = useRef(false);
    const fallosSeguidos = useRef(0);
    const reconectar = useCallback(async () => {
        if (reconectando.current) return false;
        reconectando.current = true;
        try {
            const nueva = await buscarAntena(IP_INSTALADA).catch(() => null);
            if (!nueva) return false;
            const acceso = instalacionRef.current?.acceso;
            for (const [u, c] of [...(acceso ? [[acceso.usuario, acceso.clave]] : []), [USUARIO_DE_FABRICA, CLAVE_DE_FABRICA]]) {
                try {
                    await nueva.entrar(u, c);
                    antena.current = nueva;
                    return true;
                } catch {
                    /* siguiente usuario */
                }
            }
            return false;
        } finally {
            reconectando.current = false;
        }
    }, []);
    const leer = useCallback(async () => {
        if (!antena.current || aplicando.current) return;
        try {
            setEstado(await antena.current.estado());
            setFallos(0);
        } catch {
            fallosSeguidos.current += 1;
            setFallos(fallosSeguidos.current);
            // Después de 2 lecturas fallidas: buscarla en 192.168.20.1 y entrar de nuevo
            // (cambió de dirección o se perdió la sesión al reiniciar sus servicios).
            if (fallosSeguidos.current >= 2 && await reconectar()) {
                fallosSeguidos.current = 0;
                setFallos(0);
            }
            return;
        }
        fallosSeguidos.current = 0;
    }, [reconectar]);
    useEffect(() => {
        if (paso === 'conectar' || paso === 'lista' || paso === 'terminada' || paso === 'revisar') return;
        const id = window.setInterval(() => void leer(), paso === 'alinear' ? LECTURA_MS : 4000);
        return () => window.clearInterval(id);
    }, [paso, leer]);

    const elegir = (sector: Sector) => {
        setElegido(sector);
        setClaveWifi(claveGuardada(sector.ssid));
        setVerClave(false);
        setError(null);
    };

    const cambiarPotencia = async (dbm: number) => {
        if (!antena.current) return;
        aplicando.current = true;
        setOcupado(`Aplicando la potencia de ${dbm} dBm`);
        setError(null);
        try {
            await antena.current.cambiarPotencia(dbm);
            setEstado(await antena.current.estado());
        } catch (e) {
            setError(mensajeAmigable(e, 'No se pudo cambiar la potencia'));
        } finally {
            aplicando.current = false;
            setOcupado(null);
        }
    };

    const conectar = async () => {
        if (!antena.current || !elegido) return;
        aplicando.current = true;
        setOcupado(`Aplicando la configuración de ${elegido.ssid}`);
        setError(null);
        let pasar = false;
        try {
            await antena.current.conectarSector(elegido, claveWifi.trim(), { pais: instalacion?.pais, potencia: instalacion?.potencia });
            pasar = true;
        } catch (e) {
            // La antena reinicia su red al aplicar: si se pierde la respuesta, se sigue en Alinear.
            if (esErrorDeRed(e)) pasar = true;
            else setError(mensajeAmigable(e, 'No se pudo aplicar la configuración del sector.'));
        } finally {
            aplicando.current = false;
            setOcupado(null);
        }
        if (pasar) {
            if (elegido.seguridad !== 'none' && claveWifi.trim()) localStorage.setItem(`clave-sector:${elegido.ssid}`, claveWifi.trim());
            setFallos(0);
            setPaso('alinear');
        }
    };

    /** De Alinear a Probar: se guarda la medición (después de aplicar ya no se lee igual aquí). */
    const terminarAlineacion = () => {
        if (!estado) return;
        if (veredictoInstalacion(estado).nivel === 'mala' && !window.confirm('La señal quedó débil. ¿Seguir de todos modos?')) return;
        setMedicion(estado);
        setAplicada(false);
        setSesionInstalacion(null);
        setPaso('probar');
    };

    const aplicarInstalacion = async () => {
        if (!antena.current || !instalacion) return;
        aplicando.current = true;
        setOcupado('Aplicando la configuración de instalación');
        setError(null);
        try {
            await antena.current.aplicarPlantilla(instalacion);
            setAplicada(true);
        } catch (e) {
            setError(mensajeAmigable(e, 'No se pudo configurar la antena'));
        } finally {
            aplicando.current = false;
            setOcupado(null);
        }
    };

    const guardarInstalada = () => {
        const m = medicion || estado;
        if (!m) return;
        const datos: AntenaInstalada = {
            mac: m.mac, modelo: m.modelo, ssid: m.ssid, frecuencia: m.frecuencia, senal: m.senal, ccq: m.ccq,
            capacidad: m.capacidadAirmax, distanciaM: m.distanciaM, calidad: veredictoInstalacion(m).texto, en: new Date().toISOString(),
        };
        localStorage.setItem(CLAVE_ANTENA_INSTALADA, JSON.stringify(datos));
        setInstalada(datos);
        setPaso('lista');
    };

    const aplicarCliente = async () => {
        if (!antena.current || !orden) return;
        aplicando.current = true;
        setOcupado(`Aplicando los datos de ${orden.nombre} a la antena`);
        setError(null);
        try {
            await antena.current.aplicarPlantilla(orden.plantilla);
            setAplicada(true);
        } catch (e) {
            setError(mensajeAmigable(e, 'No se pudo configurar la antena'));
        } finally {
            aplicando.current = false;
            setOcupado(null);
        }
    };

    const terminar = async () => {
        if (ordenId && instalada) {
            try {
                const { data } = await client.post<{ resumen: string }>(`/ordenes/${ordenId}/antena`, {
                    ssid: instalada.ssid || 'desconocido', frecuencia: instalada.frecuencia, senal: instalada.senal,
                    ccq: instalada.ccq && instalada.ccq > 100 ? Math.round(instalada.ccq / 10) : instalada.ccq,
                    distancia_m: instalada.distanciaM, modelo: instalada.modelo,
                    calidad: instalada.calidad, configurada: aplicada,
                });
                setRegistro(data.resumen);
            } catch {
                setError('No se pudo guardar en el sistema (¿sin internet?). Toca Terminar otra vez cuando haya señal.');
                return;
            }
        }
        localStorage.removeItem(claveOrden(ordenId || ''));
        localStorage.removeItem(CLAVE_ANTENA_INSTALADA);
        // La pantalla de la activación ya no ofrece configurar la antena.
        if (ordenId) localStorage.setItem(`antena-lista:${ordenId}`, '1');
        setPaso('terminada');
    };

    // Automático: buscar la antena y, ya dentro, aplicar los datos del cliente.
    const arrancado = useRef(false);
    useEffect(() => {
        if (!automatico || etapa !== 'cliente' || arrancado.current) return;
        arrancado.current = true;
        void buscar();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [automatico, etapa]);
    const aplicadoSolo = useRef(false);
    useEffect(() => {
        if (!automatico || paso !== 'configurar' || aplicada || aplicadoSolo.current || !orden) return;
        aplicadoSolo.current = true;
        void aplicarCliente();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [automatico, paso, aplicada, orden]);

    const instalarOtra = () => {
        localStorage.removeItem(CLAVE_ANTENA_INSTALADA);
        setInstalada(null);
        setPaso('conectar');
    };

    if (!esAppNativa()) {
        return (
            <div className="mx-auto max-w-md p-4">
                <p className={`${TARJETA} p-4 text-sm text-slate-600 dark:text-slate-300`}>
                    El asistente de antena funciona solo en la app de Android del técnico.
                </p>
            </div>
        );
    }

    const pasos = etapa === 'cliente' ? PASOS_CLIENTE : PASOS_INSTALACION;
    const indice = pasos.findIndex(([id]) => id === paso);

    return (
        <div className="mx-auto flex max-w-md flex-col gap-4 p-4 pb-24">
            <div className="flex items-center gap-2">
                <button type="button" onClick={() => navigate(-1)} className="p-2" aria-label="Atrás"><ArrowLeftIcon className="h-5 w-5" /></button>
                <h1 className="text-lg font-bold text-slate-900 dark:text-white">{paso === 'revisar' ? 'Revisar antena' : etapa === 'cliente' ? 'Antena del cliente' : 'Instalar antena'}</h1>
            </div>

            {!revisando && <ol className={`grid gap-1 ${pasos.length === 5 ? 'grid-cols-5' : 'grid-cols-3'}`}>
                {pasos.map(([id, nombre], n) => (
                    <li key={id} className="flex flex-col items-center gap-1">
                        <span className={`flex h-7 w-7 items-center justify-center rounded-full text-xs font-bold ${n < indice
                            ? 'bg-emerald-500 text-white' : n === indice ? 'bg-blue-600 text-white' : 'bg-slate-200 text-slate-500 dark:bg-slate-800'}`}>
                            {n < indice ? '✓' : n + 1}
                        </span>
                        <span className={`text-[11px] font-semibold ${n === indice ? 'text-slate-900 dark:text-white' : 'text-slate-400'}`}>{nombre}</span>
                    </li>
                ))}
            </ol>}

            {antena.current && paso !== 'conectar' && paso !== 'lista' && paso !== 'terminada' && paso !== 'revisar' && (
                <EstadoConexion ocupado={Boolean(ocupado)} fallos={fallos} enlazada={Boolean(estado?.enlazada)} />
            )}

            {error && <p className={`rounded-xl p-3 text-sm ${PILDORA.rojo}`}>{error}</p>}
            {ocupado && <Procesando titulo={ocupado} ayuda={ayuda} />}

            {ordenId && (
                <p className={`rounded-xl p-3 text-xs ${orden || etapa === 'instalacion' ? PILDORA.azul : PILDORA.ambar}`}>
                    {orden
                        ? <>Cliente <b>{orden.nombre}</b> · contrato {orden.contrato}</>
                        : ordenError && etapa === 'cliente' ? ordenError : 'Primero instala y prueba la antena; luego activas la orden.'}
                </p>
            )}

            {paso === 'conectar' && (
                <div className={`${TARJETA} flex flex-col gap-3 p-4`}>
                    <p className="text-sm font-semibold text-slate-900 dark:text-white">Paso 1: conecta la antena</p>
                    {etapa === 'cliente' ? (
                        <p className="text-sm text-slate-600 dark:text-slate-300">
                            La antena ya probada sigue en el <b>WAN</b> del módem. Con el celular en el WiFi del módem, toca <b>Buscar antena</b>.
                        </p>
                    ) : (
                        <ol className="list-decimal space-y-1 pl-5 text-sm text-slate-600 dark:text-slate-300">
                            <li>Conecta la antena (de fábrica) a un puerto <b>LAN</b> del módem, con su PoE.</li>
                            <li>Conecta este celular al <b>WiFi del módem</b>. No hace falta internet.</li>
                            <li>Toca tu antena en la lista <b>Antenas encontradas</b>.</li>
                        </ol>
                    )}
                    {!pedirClave ? (
                        <>
                            <div className="rounded-2xl border border-slate-200 p-3 dark:border-slate-700">
                                <div className="mb-2 flex items-center justify-between">
                                    <p className="flex items-center gap-2 text-sm font-semibold text-slate-900 dark:text-white">
                                        <span className="relative flex h-3 w-3"><span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" /><span className="relative inline-flex h-3 w-3 rounded-full bg-emerald-500" /></span>
                                        Antenas encontradas
                                    </p>
                                    <span className="text-[11px] text-slate-500">se actualiza sola</span>
                                </div>
                                {radar === null ? (
                                    <p className="py-3 text-center text-xs text-slate-500">Buscando antenas en la red del módem…</p>
                                ) : radar.length === 0 ? (
                                    <p className="py-3 text-center text-xs text-slate-500">Aún no aparece ninguna. Revisa el cable y que el celular esté en el WiFi del módem.</p>
                                ) : (
                                    <ul className="flex flex-col gap-1.5">
                                        {radar.map((d) => (
                                            <li key={`${d.mac}-${d.ip}`}>
                                                <button type="button" onClick={() => void buscar(d.ip)} disabled={Boolean(ocupado)}
                                                    className="flex w-full items-center gap-3 rounded-xl border border-slate-200 p-3 text-left transition active:scale-[0.99] dark:border-slate-700">
                                                    <WifiIcon className="h-6 w-6 shrink-0 text-blue-600" />
                                                    <span className="min-w-0 flex-1">
                                                        <span className="block truncate text-sm font-semibold text-slate-900 dark:text-white">{d.nombre || d.modelo || 'Antena Ubiquiti'}</span>
                                                        <span className="block truncate font-mono text-[11px] text-slate-500">{d.ip}{d.mac ? ` · ${d.mac}` : ''}{d.modelo && d.nombre ? ` · ${d.modelo}` : ''}</span>
                                                    </span>
                                                    <span className="shrink-0 text-xs font-bold text-blue-600">Abrir</span>
                                                </button>
                                            </li>
                                        ))}
                                    </ul>
                                )}
                            </div>
                            <div className="flex items-end gap-2">
                                <label className="flex-1"><span className={ETIQUETA_CAMPO}>O escribe la IP de la antena</span>
                                    <input value={ip} onChange={(e) => setIp(e.target.value)} inputMode="decimal" className={`${CAMPO} font-mono`} /></label>
                                <button type="button" onClick={() => void buscar(ip.trim())} disabled={Boolean(ocupado) || !ip.trim()} className={`${BOTON_SECUNDARIO} h-11`}>Entrar</button>
                            </div>
                            <button type="button" onClick={() => void buscar()} disabled={Boolean(ocupado)} className="text-xs font-semibold text-blue-600">Buscar automáticamente</button>
                        </>
                    ) : (
                        <>
                            <p className="text-sm text-amber-700 dark:text-amber-300">La antena no entró ni con el usuario de la empresa ni con el de fábrica. Escribe su usuario y clave.</p>
                            <label><span className={ETIQUETA_CAMPO}>Usuario</span>
                                <input value={usuario} onChange={(e) => setUsuario(e.target.value)} autoCapitalize="none" className={CAMPO} /></label>
                            <label><span className={ETIQUETA_CAMPO}>Clave</span>
                                <input value={clave} onChange={(e) => setClave(e.target.value)} type="password" className={CAMPO} /></label>
                            <button type="button" onClick={() => void entrar()} disabled={Boolean(ocupado)} className={BOTON_PRIMARIO}>Entrar</button>
                        </>
                    )}
                    {etapa === 'cliente' && (
                        <button type="button" onClick={instalarOtra} className="text-xs font-semibold text-slate-500">Instalar otra antena (empezar de nuevo)</button>
                    )}
                </div>
            )}
            {paso === 'red' && (
                <div className={`${TARJETA} flex flex-col gap-3 p-4`}>
                    <div className="flex items-center justify-between">
                        <p className="text-sm font-semibold text-slate-900 dark:text-white">Paso 2: conéctame a una red WiFi</p>
                        <button type="button" onClick={() => void escanear()} disabled={Boolean(ocupado)} className={BOTON_SECUNDARIO} aria-label="Buscar redes">
                            <ArrowPathIcon className="h-4 w-4" />
                        </button>
                    </div>
                    <p className="text-xs text-slate-500">Elige el sector de FdezNet con mejor señal (el de arriba es el más fuerte).</p>
                    {sectores && sectores.length === 0 && <p className="text-sm text-slate-500">No se ve ninguna red. Apunta la antena hacia la torre y busca otra vez.</p>}
                    {sectores && sectores.length > 0 && (
                        <ul className="flex flex-col gap-1.5">
                            {sectores.map((s) => {
                                const c = calidadSenal(s.senal);
                                const activo = elegido?.mac === s.mac;
                                return (
                                    <li key={s.mac}>
                                        <button
                                            type="button"
                                            onClick={() => elegir(s)}
                                            disabled={Boolean(ocupado)}
                                            className={`flex w-full items-center gap-3 rounded-xl border p-3 text-left transition ${activo
                                                ? 'border-blue-500 bg-blue-50 dark:bg-blue-500/10' : 'border-slate-200 dark:border-slate-700'}`}
                                        >
                                            <WifiIcon className={`h-5 w-5 shrink-0 ${c.tono === 'verde' ? 'text-emerald-500' : c.tono === 'ambar' ? 'text-amber-500' : 'text-rose-500'}`} />
                                            <span className="min-w-0 flex-1">
                                                <span className="flex items-center gap-1 truncate text-sm font-semibold text-slate-800 dark:text-slate-100">
                                                    {s.ssid}
                                                    {s.seguridad !== 'none' && <LockClosedIcon className="h-3.5 w-3.5 shrink-0 text-slate-400" />}
                                                </span>
                                                <span className="text-xs text-slate-500">{s.frecuencia} GHz · {s.seguridad === 'none' ? 'abierta' : s.seguridad.toUpperCase()}</span>
                                                <Saturacion info={infoDeSector(s, conocidos)} hayLista={conocidos.length > 0} />
                                            </span>
                                            <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs font-semibold ${PILDORA[c.tono]}`}>{s.senal} dBm</span>
                                        </button>
                                        {activo && (
                                            <div className="mt-1.5 flex flex-col gap-2 rounded-xl bg-slate-50 p-3 dark:bg-slate-800/60">
                                                {s.seguridad !== 'none' && (
                                                    <label><span className={ETIQUETA_CAMPO}>Clave WiFi de {s.ssid}</span>
                                                        <span className="relative block">
                                                            <input value={claveWifi} onChange={(e) => setClaveWifi(e.target.value)} type={verClave ? 'text' : 'password'}
                                                                autoCapitalize="none" autoCorrect="off" spellCheck={false} className={`${CAMPO} pr-11 font-mono`} />
                                                            <button type="button" onClick={() => setVerClave((v) => !v)} className="absolute inset-y-0 right-0 flex w-11 items-center justify-center text-slate-500" aria-label={verClave ? 'Ocultar clave' : 'Ver clave'}>
                                                                {verClave ? <EyeSlashIcon className="h-5 w-5" /> : <EyeIcon className="h-5 w-5" />}
                                                            </button>
                                                        </span>
                                                    </label>
                                                )}
                                                <button type="button" onClick={() => void conectar()} disabled={Boolean(ocupado)} className={BOTON_PRIMARIO}>
                                                    Conectar
                                                </button>
                                            </div>
                                        )}
                                    </li>
                                );
                            })}
                        </ul>
                    )}
                </div>
            )}

            {paso === 'revisar' && antena.current && (
                <RevisionAntena antena={antena.current} onAlinear={() => setPaso('alinear')}
                    onReconfigurar={() => { setRevisando(false); irARed(); }} />
            )}

            {paso === 'alinear' && estado && <Alineacion estado={estado} sinRespuesta={sinRespuesta}
                onCambiar={irARed} onTerminar={revisando ? () => setPaso('revisar') : terminarAlineacion} ocupado={Boolean(ocupado)}
                textoSiguiente={revisando ? 'Listo: volver a la revisión' : 'Siguiente: probar'}
                pitido={pitido} onPitido={() => void cambiarPitido()} onPotencia={(dbm) => void cambiarPotencia(dbm)} />}

            {paso === 'probar' && (
                <div className={`${TARJETA} flex flex-col gap-3 p-4`} data-testid="probar">
                    <p className="text-sm font-semibold text-slate-900 dark:text-white">Paso 4: prueba la antena con el PPPoE de instalación</p>
                    {!instalacion ? (
                        <p className="text-sm text-amber-700 dark:text-amber-300">Falta la configuración de instalación: abre esta pantalla con internet una vez.</p>
                    ) : !aplicada ? (
                        <>
                            <dl className="grid grid-cols-2 gap-x-3 gap-y-1 rounded-xl bg-slate-50 p-3 text-xs dark:bg-slate-800/60">
                                <dt className="text-slate-500">Modo</dt><dd className="font-semibold">Router</dd>
                                <dt className="text-slate-500">PPPoE de instalación</dt><dd className="font-mono font-semibold">{instalacion.pppoe_usuario}</dd>
                                <dt className="text-slate-500">Red al módem</dt><dd className="font-mono font-semibold">{instalacion.lan_ip}</dd>
                                <dt className="text-slate-500">Sector</dt><dd className="font-semibold">{medicion?.ssid} · {medicion?.senal} dBm</dd>
                                <dt className="text-slate-500">MAC</dt><dd className="font-mono font-semibold">{medicion?.mac || '—'}</dd>
                            </dl>
                            <button type="button" onClick={() => void aplicarInstalacion()} disabled={Boolean(ocupado)} className={BOTON_PRIMARIO}>
                                Aplicar configuración de instalación
                            </button>
                        </>
                    ) : (
                        <>
                            <p className={`rounded-xl p-3 text-sm ${PILDORA.verde}`}>✓ Configuración de instalación aplicada.</p>
                            <ol className="list-decimal space-y-1 pl-5 text-sm text-slate-700 dark:text-slate-200">
                                <li>Pasa el cable de la antena al puerto <b>WAN</b> (azul) del módem.</li>
                                <li>El módem va de fábrica (IP dinámica): ponle el WiFi del cliente.</li>
                                <li>Espera aquí: el sistema confirma cuando la antena tenga servicio.</li>
                            </ol>
                            <div className="rounded-xl bg-slate-50 p-3 text-sm dark:bg-slate-800/60">
                                <Comprobacion ok={Boolean(sesionInstalacion)} texto={sesionInstalacion
                                    ? `La antena tiene servicio (PPPoE de instalación en ${sesionInstalacion.router}, ${sesionInstalacion.ip})`
                                    : 'Esperando el PPPoE de instalación de esta antena…'} />
                                {!sesionInstalacion && <p className="mt-1 text-[11px] text-slate-500">Se revisa cada 5 s; necesita internet (llega por la misma antena).</p>}
                            </div>
                            {sesionInstalacion && antena.current && (
                                <RevisionAntena key={antena.current.base} antena={antena.current} compacta />
                            )}
                            <button type="button" onClick={guardarInstalada} disabled={!sesionInstalacion} className={BOTON_EXITO}>Antena funcionando: seguir</button>
                            <button type="button" onClick={guardarInstalada} className="text-xs font-semibold text-slate-500">Seguir sin confirmar</button>
                        </>
                    )}
                </div>
            )}

            {paso === 'lista' && (
                <div className={`${TARJETA} flex flex-col items-center gap-3 p-6 text-center`}>
                    <CheckCircleIcon className="h-12 w-12 text-emerald-500" />
                    <p className="text-lg font-bold text-slate-900 dark:text-white">Prueba de antena exitosa</p>
                    <p className="text-sm text-slate-600 dark:text-slate-300">
                        {instalada?.ssid} · {instalada?.senal} dBm · calidad <b>{instalada?.calidad}</b>. Ya tiene servicio de instalación.
                        Al dar de alta al cliente, el asistente le pone sus datos a la antena solo.
                    </p>
                    <button type="button" onClick={() => navigate(ordenId ? `/tech/activar/${ordenId}` : '/tech/activar/nueva')} className={BOTON_EXITO}>
                        {ordenId ? 'Activar al cliente' : 'Dar de alta al cliente (nueva instalación)'}
                    </button>
                    <button type="button" onClick={() => { localStorage.removeItem(CLAVE_ANTENA_INSTALADA); setInstalada(null); navigate('/tech/dashboard'); }}
                        className="text-xs font-semibold text-slate-500">
                        No se instala: cerrar prueba
                    </button>
                </div>
            )}

            {paso === 'configurar' && (
                <div className={`${TARJETA} flex flex-col gap-3 p-4`} data-testid="configurar">
                    <p className="text-sm font-semibold text-slate-900 dark:text-white">Paso 2: pon los datos del cliente</p>
                    {!orden ? (
                        <p className="text-sm text-amber-700 dark:text-amber-300">Faltan los datos del cliente. Activa la orden con internet y abre el asistente desde ella.</p>
                    ) : !aplicada ? (
                        <>
                            <dl className="grid grid-cols-2 gap-x-3 gap-y-1 rounded-xl bg-slate-50 p-3 text-xs dark:bg-slate-800/60">
                                <dt className="text-slate-500">Cliente</dt><dd className="font-semibold">{orden.nombre}</dd>
                                <dt className="text-slate-500">PPPoE</dt><dd className="font-mono font-semibold">{orden.plantilla.pppoe_usuario}</dd>
                                <dt className="text-slate-500">IP de la antena</dt><dd className="font-mono font-semibold">{orden.plantilla.ip} (VLAN {orden.plantilla.vlan})</dd>
                                <dt className="text-slate-500">Sector</dt><dd className="font-semibold">{instalada?.ssid} · {instalada?.senal} dBm</dd>
                            </dl>
                            <button type="button" onClick={() => void aplicarCliente()} disabled={Boolean(ocupado)} className={BOTON_PRIMARIO}>
                                Aplicar datos del cliente
                            </button>
                        </>
                    ) : (
                        <>
                            <p className={`rounded-xl p-3 text-sm ${PILDORA.verde}`}>✓ Datos del cliente aplicados. La antena cambia al PPPoE de {orden.nombre}.</p>
                            <div className="flex flex-col gap-1.5 rounded-xl bg-slate-50 p-3 text-sm dark:bg-slate-800/60">
                                <Comprobacion ok={Boolean(conexion?.pppoe.conectado)} texto={conexion?.pppoe.conectado ? `PPPoE del cliente conectado (${conexion.pppoe.ip})` : 'Esperando el PPPoE del cliente…'} />
                                <Comprobacion ok={Boolean(conexion?.antena?.responde)} texto={conexion?.antena?.responde ? `La antena responde en ${conexion.ip_antena}` : 'Esperando que la antena responda en su IP…'} />
                            </div>
                            {conexion?.pppoe.conectado && antena.current && (
                                <RevisionAntena key={antena.current.base} antena={antena.current} compacta />
                            )}
                            <button type="button" onClick={() => void terminar()} disabled={!conexion?.pppoe.conectado} className={BOTON_EXITO}>Terminar instalación</button>
                            <button type="button" onClick={() => void terminar()} className="text-xs font-semibold text-slate-500">Terminar sin confirmar</button>
                        </>
                    )}
                </div>
            )}

            {paso === 'terminada' && (
                <div className={`${TARJETA} flex flex-col items-center gap-3 p-6 text-center`}>
                    <CheckCircleIcon className="h-12 w-12 text-emerald-500" />
                    <p className="text-lg font-bold text-slate-900 dark:text-white">Antena del cliente lista</p>
                    <p className="text-sm text-slate-600 dark:text-slate-300">{registro || 'Antena con los datos del cliente.'}</p>
                    {ordenId ? (
                        <>
                            <p className="text-xs text-slate-500">Falta cerrar la activación: explicar el cobro al cliente y elegir cómo paga el prorrateo.</p>
                            <button type="button" onClick={() => navigate(`/tech/activar/${ordenId}`)} className={BOTON_EXITO}>Terminar activación (cobro y prorrateo)</button>
                        </>
                    ) : (
                        <button type="button" onClick={() => navigate('/tech/dashboard')} className={BOTON_EXITO}>Volver al inicio</button>
                    )}
                </div>
            )}
        </div>
    );
}

function Alineacion({ estado, sinRespuesta, onCambiar, onTerminar, ocupado, pitido, onPitido, textoSiguiente, onPotencia }: {
    estado: EstadoAntena; sinRespuesta: boolean; onCambiar: () => void; onTerminar: () => void; ocupado: boolean;
    pitido: boolean; onPitido: () => void; textoSiguiente: string; onPotencia: (dbm: number) => void;
}) {
    const [potencia, setPotencia] = useState<number | null>(null);
    const actual = estado.potencia ?? null;
    const elegida = potencia ?? actual ?? 5;
    const enlazada = Boolean(estado.enlazada);
    const v = veredictoInstalacion(estado);
    const colores = {
        excelente: { texto: 'text-emerald-600', fondo: 'bg-emerald-500', caja: 'bg-emerald-50 text-emerald-800 dark:bg-emerald-500/10 dark:text-emerald-200' },
        optima: { texto: 'text-green-600', fondo: 'bg-green-500', caja: 'bg-green-50 text-green-800 dark:bg-green-500/10 dark:text-green-200' },
        regular: { texto: 'text-amber-500', fondo: 'bg-amber-500', caja: 'bg-amber-50 text-amber-800 dark:bg-amber-500/10 dark:text-amber-200' },
        mala: { texto: 'text-rose-600', fondo: 'bg-rose-500', caja: 'bg-rose-50 text-rose-800 dark:bg-rose-500/10 dark:text-rose-200' },
    }[v.nivel];
    // -90 dBm = vacío, -50 dBm = lleno.
    const llenado = enlazada && estado.senal ? Math.max(4, Math.min(100, ((estado.senal + 90) / 40) * 100)) : 0;

    return (
        <div className={`${TARJETA} flex flex-col gap-3 p-4`} data-testid="alineacion">
            <div className="flex items-center justify-between">
                <p className="text-sm font-semibold text-slate-900 dark:text-white">Paso 3: alinea la antena</p>
                {enlazada && !sinRespuesta && <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${PILDORA.verde}`}>● En vivo</span>}
            </div>
            {enlazada ? (
                <p className="text-center text-xs text-slate-500">Conectada a <b>{estado.ssid}</b> · {estado.frecuencia}</p>
            ) : (
                <div className="flex flex-col items-center gap-2 rounded-2xl bg-amber-50 p-4 text-center dark:bg-amber-500/10">
                    <ArrowPathIcon className="h-8 w-8 animate-spin text-amber-600" />
                    <p className="text-sm font-bold text-amber-800 dark:text-amber-200">Conectando al sector{estado.ssid ? ` ${estado.ssid}` : ''}…</p>
                    <p className="text-xs text-amber-800/80 dark:text-amber-200/80">Sin enlace todavía. En cuanto se enlace, aquí aparecen la señal y los datos para alinear.</p>
                </div>
            )}

            <div className={`rounded-2xl p-4 text-center ${colores.caja}`}>
                <p className="text-xs font-semibold uppercase tracking-wide opacity-80">Instalación</p>
                <p className="text-2xl font-black">{v.texto}</p>
                <p className="mt-1 text-xs">{v.consejo}</p>
            </div>

            <p className={`text-center text-6xl font-black tabular-nums ${colores.texto}`}>{enlazada ? estado.senal : '—'}<span className="text-2xl"> dBm</span></p>
            <div className="h-3 overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                <div className={`h-full rounded-full transition-all duration-500 ${colores.fondo}`} style={{ width: `${llenado}%` }} />
            </div>

            <div className="grid grid-cols-3 gap-2 text-center">
                <Dato nombre="CCQ" valor={estado.ccq} sufijo="%" />
                <Dato nombre="Calidad airMAX" valor={estado.calidadAirmax} sufijo="%" />
                <Dato nombre="Capacidad airMAX" valor={estado.capacidadAirmax} sufijo="%" />
                <Dato nombre="Ruido" valor={estado.ruido} sufijo=" dBm" />
                <Dato nombre="Subida" valor={estado.txMbps} sufijo=" Mbps" />
                <Dato nombre="Bajada" valor={estado.rxMbps} sufijo=" Mbps" />
            </div>

            <div className="rounded-xl bg-slate-50 p-2 text-center dark:bg-slate-800/60">
                <p className="text-[10px] font-semibold uppercase text-slate-500">Distancia a la torre</p>
                <p className="text-sm font-bold tabular-nums text-slate-900 dark:text-white">
                    {estado.distanciaM ? (estado.distanciaM >= 1000 ? `${(estado.distanciaM / 1000).toFixed(2)} km` : `${estado.distanciaM} m`)
                        : enlazada && estado.distanciaM === 0 ? 'Muy cerca (menos de 150 m)' : '—'}
                </p>
            </div>

            <div className="flex items-center gap-2 rounded-xl bg-slate-50 p-2 dark:bg-slate-800/60">
                <span className="flex-1 text-xs font-semibold text-slate-600 dark:text-slate-300">
                    Potencia {actual !== null ? `(ahora ${actual} dBm)` : ''}
                </span>
                <button type="button" onClick={() => setPotencia(Math.max(1, elegida - 1))} disabled={ocupado} className={`${BOTON_SECUNDARIO} h-9 w-9 px-0`} aria-label="Bajar potencia">−</button>
                <span className="w-14 text-center text-sm font-bold tabular-nums">{elegida} dBm</span>
                <button type="button" onClick={() => setPotencia(Math.min(28, elegida + 1))} disabled={ocupado} className={`${BOTON_SECUNDARIO} h-9 w-9 px-0`} aria-label="Subir potencia">+</button>
                <button type="button" onClick={() => { onPotencia(elegida); setPotencia(null); }} disabled={ocupado || elegida === actual}
                    className="h-9 rounded-lg bg-blue-600 px-3 text-xs font-bold text-white disabled:opacity-40">Aplicar</button>
            </div>

            <button type="button" onClick={onPitido}
                className={`flex h-12 items-center justify-center gap-2 rounded-xl text-sm font-bold transition ${pitido
                    ? 'bg-violet-600 text-white' : 'border border-violet-300 text-violet-700 dark:border-violet-500/40 dark:text-violet-300'}`}>
                {pitido ? '🔊 Pitido activo: toca para apagarlo' : '🔈 Activar pitido para alinear'}
            </button>
            {pitido && <p className="-mt-1 text-center text-[11px] text-slate-500">Agudo y rápido = excelente · medio = óptima · lento = aceptable · grave = débil. Sigue sonando con el celular bloqueado.</p>}

            <div className="grid grid-cols-2 gap-2">
                <button type="button" onClick={onCambiar} disabled={ocupado} className={`${BOTON_SECUNDARIO} h-11`}>Cambiar de sector</button>
                <button type="button" onClick={onTerminar} disabled={ocupado || !enlazada} className={BOTON_EXITO}>{textoSiguiente}</button>
            </div>
        </div>
    );
}

function Dato({ nombre, valor, sufijo }: { nombre: string; valor: number | null | undefined; sufijo: string }) {
    return (
        <div className="rounded-xl bg-slate-50 p-2 dark:bg-slate-800/60">
            <p className="text-[10px] font-semibold uppercase text-slate-500">{nombre}</p>
            <p className="text-sm font-bold tabular-nums text-slate-900 dark:text-white">{valor ?? '—'}{valor !== null && valor !== undefined ? sufijo : ''}</p>
        </div>
    );
}

function Saturacion({ info, hayLista }: { info: InfoSector | null; hayLista: boolean }) {
    if (!info) {
        return hayLista ? <span className="mt-0.5 block text-[11px] text-slate-400">No es un sector de FdezNet (módem o red ajena)</span> : null;
    }
    if (info.clientes === null) return null;
    const lleno = info.clientes >= SECTOR_SATURADO;
    const casi = info.clientes >= SECTOR_CASI_LLENO;
    return (
        <span className={`mt-0.5 block text-[11px] font-semibold ${lleno ? 'text-rose-600' : casi ? 'text-amber-600' : 'text-slate-500'}`}>
            {info.nombre} · {info.clientes} clientes{lleno ? ' · ⚠️ saturado, usa otro sector' : casi ? ' · casi lleno' : ''}
        </span>
    );
}

function Comprobacion({ ok, texto }: { ok: boolean; texto: string }) {
    return (
        <p className={`flex items-center gap-2 ${ok ? 'text-emerald-700 dark:text-emerald-300' : 'text-slate-500'}`}>
            {ok ? <CheckCircleIcon className="h-5 w-5" /> : <ArrowPathIcon className="h-5 w-5 animate-spin" />} {texto}
        </p>
    );
}

/** Pantalla de espera centrada mientras se aplica algo en la antena. */
function Procesando({ titulo, ayuda }: { titulo: string; ayuda: string | null }) {
    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/60 p-6 backdrop-blur-sm">
            <div className="flex w-full max-w-xs flex-col items-center gap-4 rounded-3xl bg-white p-6 text-center shadow-2xl dark:bg-slate-900">
                <span className="relative flex h-16 w-16 items-center justify-center">
                    <span className="absolute inset-0 animate-ping rounded-full bg-blue-400/30" />
                    <ArrowPathIcon className="h-10 w-10 animate-spin text-blue-600" />
                </span>
                <p className="text-base font-bold text-slate-900 dark:text-white">{titulo}…</p>
                <p className="text-xs text-slate-500 dark:text-slate-400">
                    La antena puede reiniciar su red un momento. No cierres la app ni desconectes el módem.
                </p>
                {ayuda && <p className="rounded-xl bg-amber-50 p-2 text-xs font-semibold text-amber-800 dark:bg-amber-500/10 dark:text-amber-200">{ayuda}</p>}
            </div>
        </div>
    );
}

/** Si la antena responde: en línea, aplicando, reconectando o sin respuesta. */
function EstadoConexion({ ocupado, fallos, enlazada }: { ocupado: boolean; fallos: number; enlazada: boolean }) {
    const [texto, tono] = ocupado
        ? ['Aplicando cambios en la antena', 'azul' as const]
        : fallos >= 5
            ? ['Sin respuesta de la antena', 'rojo' as const]
            : fallos > 0
                ? ['Reconectando con la antena…', 'ambar' as const]
                : enlazada ? ['Antena en línea · enlazada al sector', 'verde' as const] : ['Antena en línea · sin enlace al sector', 'ambar' as const];
    return (
        <p className={`flex items-center justify-center gap-2 rounded-full px-3 py-1.5 text-xs font-semibold ${PILDORA[tono]}`}>
            <span className={`h-2 w-2 rounded-full ${tono === 'verde' ? 'bg-emerald-500' : tono === 'rojo' ? 'bg-rose-500' : tono === 'azul' ? 'animate-pulse bg-blue-500' : 'animate-pulse bg-amber-500'}`} />
            {texto}
        </p>
    );
}
