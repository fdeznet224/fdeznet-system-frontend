/**
 * Hablar con una antena Ubiquiti (airOS 6 y 8) desde el celular del técnico.
 *
 * Solo funciona en la app de Android: el navegador bloquea las llamadas de
 * fdezpay.com a http://192.168.1.20 (CORS y contenido mixto); la app las hace
 * por lo nativo (CapacitorHttp). La sesión de airOS es una cookie que se
 * guarda aquí y se manda a mano, sin depender del gestor de cookies.
 */
import { Capacitor, CapacitorCookies, registerPlugin } from '@capacitor/core';

interface HttpResponse {
    status: number;
    headers: Record<string, string>;
    data: string;
}

/** Componente nativo de la app (AntenaHttpPlugin.java): acepta el certificado
 * propio de airOS, solo para IPs de la red local, y no sigue redirecciones. */
const AntenaHttp = registerPlugin<{
    request(opciones: {
        url: string; method: string; headers?: Record<string, string>; timeoutMs?: number;
        campos?: Campo[]; formulario?: Record<string, string>;
    }): Promise<HttpResponse>;
    iniciarPitido(opciones: { url: string; cookie: string }): Promise<void>;
    descubrir(opciones: { esperaMs?: number; ips?: string[] }): Promise<{ equipos: EquipoDescubierto[] }>;
    saltos(): Promise<{ ips: string[] }>;
    detenerPitido(): Promise<void>;
}>('AntenaHttp');

export const IP_DE_FABRICA = '192.168.1.20';
export const USUARIO_DE_FABRICA = 'ubnt';
export const CLAVE_DE_FABRICA = 'ubnt';
const ESPERA_MS = 6000;

export function esAppNativa(): boolean {
    return Capacitor.isNativePlatform();
}

/** Para probar la antena con el PPPoE de instalación (GET /red-inalambrica/antena/instalacion). */
export interface PlantillaInstalacion {
    pppoe_usuario: string;
    /** Usuario de la empresa para todas las antenas (se pone al entrar a una de fábrica). */
    acceso?: { usuario: string; clave: string; clave_hash: string } | null;
    lan_ip: string;
    pais: string;
    potencia: number;
    borrar: string[];
    claves: Record<string, string>;
}

/** La arma el servidor (GET /ordenes/{id}/antena) con los datos del cliente. */
export interface PlantillaAntena {
    ip: string;
    mascara: string;
    gateway: string;
    vlan: number;
    lan_ip: string;
    nombre: string;
    usuario: string | null;
    usuario_empresa: boolean;
    pppoe_usuario: string;
    borrar: string[];
    claves: Record<string, string>;
}

export interface EstadoAntena {
    modelo?: string;
    firmware?: string;
    nombre?: string;
    modo?: string;
    ssid?: string;
    senal?: number | null;
    ruido?: number | null;
    ccq?: number | null;
    /** airMAX: calidad y capacidad (%), y velocidades de enlace (Mbps). */
    calidadAirmax?: number | null;
    capacidadAirmax?: number | null;
    txMbps?: number | null;
    rxMbps?: number | null;
    frecuencia?: string;
    distanciaM?: number | null;
    apMac?: string;
    /** MAC del radio (ath0): la que ve el MikroTik en el PPPoE. */
    mac?: string;
    /** Potencia de transmisión actual (dBm). */
    potencia?: number | null;
    enlazada: boolean;
}

/** Revisión de una antena ya instalada (airOS 6): lo que ayuda a encontrar una falla. */
export interface Diagnostico {
    nombre?: string;
    modelo?: string;
    mac?: string;
    firmware?: string;
    encendidaSeg: number | null;
    modoRed: 'router' | 'bridge' | string;
    sector?: string;
    frecuencia?: string;
    anchoCanal: number | null;
    potencia: number | null;
    enlazada: boolean;
    senalLocal: number | null;
    senalRemota: number | null;
    ruido: number | null;
    txMbps: number | null;
    rxMbps: number | null;
    distanciaM: number | null;
    ccq: number | null;
    calidadAirmax: number | null;
    capacidadAirmax: number | null;
    enlaceSeg: number | null;
    ap: { nombre?: string; modelo?: string } | null;
    cable: { conectado: boolean; velocidad: number | null; completo: boolean; errores: number };
    pppoe: { activo: boolean; ip?: string };
    ipAdmin?: string;
    ipLan?: string;
    /** Bytes acumulados del servicio (bajada/subida): con dos lecturas se saca el tráfico. */
    bytes: { bajada: number; subida: number };
    cpu: number | null;
}

export interface Sector {
    ssid: string;
    mac: string;
    senal: number;
    ruido: number | null;
    frecuencia: string;
    seguridad: string;
}

type Campo = { key: string; value: string; type: 'string' } | { key: string; value: string; type: 'base64File'; fileName: string; contentType: string };

export class Antena {
    readonly base: string;
    private cookie = '';
    private csrf = '';
    version: 6 | 8 | null = null;
    private credenciales: { usuario: string; clave: string } | null = null;

    constructor(ip = IP_DE_FABRICA, https = true) {
        this.base = `${https ? 'https' : 'http'}://${ip}`;
    }

    private guardarCookie(respuesta: HttpResponse) {
        const cabeceras = respuesta.headers || {};
        for (const [nombre, valor] of Object.entries(cabeceras)) {
            if (nombre.toLowerCase() !== 'set-cookie' || !valor) continue;
            // "AIROS_SESSIONID=abc; Path=/" (puede venir más de una, separadas por coma).
            const pares = String(valor).split(/,(?=\s*[A-Za-z0-9_]+=)/).map((c) => c.split(';')[0].trim()).filter(Boolean);
            const actuales = new Map(this.cookie.split('; ').filter(Boolean).map((c) => [c.split('=')[0], c]));
            for (const par of pares) actuales.set(par.split('=')[0], par);
            this.cookie = [...actuales.values()].join('; ');
        }
        const csrf = Object.entries(cabeceras).find(([n]) => n.toLowerCase() === 'x-csrf-id');
        if (csrf) this.csrf = String(csrf[1]);
    }

    get cookieDeSesion(): string {
        return this.cookie;
    }

    private cabeceras(extra: Record<string, string> = {}): Record<string, string> {
        return {
            ...(this.cookie ? { Cookie: this.cookie } : {}),
            ...(this.csrf ? { 'X-CSRF-ID': this.csrf } : {}),
            ...extra,
        };
    }

    async pedir(ruta: string, opciones: { metodo?: string; campos?: Campo[]; formulario?: Record<string, string> } = {}): Promise<HttpResponse> {
        const { metodo = 'GET', campos, formulario } = opciones;
        const respuesta = await AntenaHttp.request({
            url: `${this.base}${ruta}`,
            method: metodo,
            timeoutMs: ESPERA_MS,
            headers: this.cabeceras(),
            ...(campos ? { campos } : formulario ? { formulario } : {}),
        });
        this.guardarCookie(respuesta);
        return respuesta;
    }

    private static json<T>(respuesta: HttpResponse): T | null {
        if (respuesta.status !== 200) return null;
        const texto = String(respuesta.data || '').trim();
        if (!texto.startsWith('{') && !texto.startsWith('[')) return null;
        try {
            return JSON.parse(texto) as T;
        } catch {
            return null;
        }
    }

    /** ¿Hay una antena de Ubiquiti en esa IP? (contesta su página de entrada). */
    async responde(): Promise<boolean> {
        try {
            const r = await this.pedir('/login.cgi');
            const texto = String(r.data || '');
            // HTTP de una antena que obliga a HTTPS contesta 302: se prueba la HTTPS.
            return r.status === 200 && /airos|ubnt|ubiquiti|login\.cgi|api\/auth/i.test(texto);
        } catch {
            return false;
        }
    }

    /**
     * Entra con usuario y clave. airOS 8: /api/auth. airOS 6: primero se pide
     * la sesión y luego el formulario (uri, username, password; probado con
     * una LiteBeam M5 v6.3.11 de fábrica).
     */
    async entrar(usuario = USUARIO_DE_FABRICA, clave = CLAVE_DE_FABRICA): Promise<void> {
        this.credenciales = { usuario, clave };
        this.cookie = '';
        this.csrf = '';
        // Android guarda solo las cookies (CookieManager): si ya se entró antes a
        // esta antena, airOS no manda sesión nueva y la de aquí queda vacía.
        await CapacitorCookies.clearCookies({ url: this.base }).catch(() => undefined);
        const r8 = await this.pedir('/api/auth', { formulario: { username: usuario, password: clave } }).catch(() => null);
        if (r8 && r8.status === 200 && this.csrf) {
            this.version = 8;
            return;
        }
        this.version = 6;
        await this.pedir('/login.cgi');
        await this.pedir('/login.cgi', {
            metodo: 'POST',
            campos: [
                { key: 'uri', value: '/index.cgi', type: 'string' },
                { key: 'username', value: usuario, type: 'string' },
                { key: 'password', value: clave, type: 'string' },
            ],
        });
        const prueba = Antena.json<Record<string, unknown>>(await this.pedir('/status.cgi'));
        if (!prueba) throw new Error('Usuario o clave incorrectos');
    }

    async estado(): Promise<EstadoAntena> {
        type Valores = Record<string, string | number | undefined> & { polling?: Record<string, number> };
        const datos = Antena.json<{ host?: Valores; wireless?: Valores; interfaces?: Array<{ ifname?: string; hwaddr?: string }> }>(await this.pedir('/status.cgi'));
        if (!datos) throw new Error('La antena no mostró su estado');
        const host: Valores = datos.host || {};
        const wifi: Valores = datos.wireless || {};
        const texto = (v: string | number | undefined) => (v === undefined ? undefined : String(v));
        const numero = (v: unknown) => (v === undefined || v === null || v === '' ? null : Number(v));
        return {
            modelo: texto(host.devmodel),
            firmware: texto(host.fwversion),
            nombre: texto(host.hostname),
            modo: texto(wifi.mode),
            ssid: texto(wifi.essid),
            senal: numero(wifi.signal),
            ruido: numero(wifi.noisef),
            // airOS 6 da el CCQ en décimas (994 = 99.4 %).
            ccq: ((v) => (v === null ? null : v > 100 ? Math.round(v / 10) : v))(numero(wifi.ccq)),
            calidadAirmax: numero(wifi.polling?.quality),
            capacidadAirmax: numero(wifi.polling?.capacity),
            txMbps: numero(wifi.txrate),
            rxMbps: numero(wifi.rxrate),
            frecuencia: texto(wifi.frequency),
            distanciaM: numero(wifi.distance),
            apMac: texto(wifi.apmac),
            mac: (datos.interfaces || []).find((i) => i.ifname === 'ath0')?.hwaddr,
            potencia: numero(wifi.txpower),
            // Al reconectar airOS deja la MAC del AP con señal 0: eso no es enlace.
            enlazada: Boolean(wifi.apmac) && wifi.apmac !== '00:00:00:00:00:00' && Number(wifi.signal) < 0,
        };
    }

    /** Revisión completa (airOS 6: status.cgi, sta.cgi e iflist.cgi). */
    async diagnostico(): Promise<Diagnostico> {
        type Mapa = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
        const [st, sta, ifl] = await Promise.all([
            this.pedir('/status.cgi').then((r) => Antena.json<Mapa>(r)),
            this.pedir('/sta.cgi').then((r) => Antena.json<Mapa[]>(r)).catch(() => null),
            this.pedir('/iflist.cgi').then((r) => Antena.json<Mapa>(r)).catch(() => null),
        ]);
        if (!st) throw new Error('La antena no mostró su estado');
        const host: Mapa = st.host || {};
        const w: Mapa = st.wireless || {};
        const num = (v: unknown) => (v === undefined || v === null || v === '' || Number.isNaN(Number(v)) ? null : Number(v));
        const estacion: Mapa = (sta || [])[0] || {};
        const remoto: Mapa = estacion.remote || {};
        const interfaces: Mapa[] = (ifl?.interfaces as Mapa[]) || [];
        const iface = (n: string) => interfaces.find((i) => i.ifname === n);
        const eth = iface('eth0');
        const ethEstado: Mapa = (eth?.status?.[0] as Mapa) || (st.interfaces || []).find((i: Mapa) => i.ifname === 'eth0')?.status || {};
        const ethStats: Mapa = eth?.stats || {};
        const ppp = iface('ppp0');
        const admin = interfaces.find((i) => /^ath0\.\d+$/.test(String(i.ifname)) && i.ipv4?.addr);
        const servicio = ppp || iface('ath0');
        const enlazada = Boolean(w.apmac) && w.apmac !== '00:00:00:00:00:00' && Number(w.signal) < 0;
        const distancias = [num(w.distance), num(estacion.distance), num(remoto.distance)].filter((d): d is number => d !== null && d > 0);
        return {
            nombre: host.hostname,
            modelo: String(host.devmodel || '').trim() || undefined,
            mac: (st.interfaces || []).find((i: Mapa) => i.ifname === 'ath0')?.hwaddr,
            firmware: host.fwversion,
            encendidaSeg: num(host.uptime),
            modoRed: host.netrole || '',
            sector: w.essid,
            frecuencia: w.frequency,
            anchoCanal: num(w.chanbw) || num(w.chwidth),
            potencia: num(w.txpower),
            enlazada,
            senalLocal: enlazada ? num(w.signal) : null,
            senalRemota: enlazada ? num(remoto.signal) : null,
            ruido: num(w.noisef),
            txMbps: num(w.txrate),
            rxMbps: num(w.rxrate),
            distanciaM: distancias.length ? Math.max(...distancias) : null,
            ccq: ((v) => (v === null ? null : v > 100 ? Math.round(v / 10) : v))(num(w.ccq)),
            calidadAirmax: num(w.polling?.quality),
            capacidadAirmax: num(w.polling?.capacity),
            enlaceSeg: num(estacion.uptime),
            ap: enlazada && (remoto.hostname || remoto.platform) ? { nombre: remoto.hostname, modelo: remoto.platform } : null,
            cable: {
                conectado: Number(ethEstado.plugged) === 1,
                velocidad: num(ethEstado.speed),
                completo: Number(ethEstado.duplex) === 1,
                errores: ['rx_errors', 'rx_frame', 'rx_crc', 'tx_errors', 'collisions'].reduce((t, k) => t + (num(ethStats[k]) || 0), 0),
            },
            pppoe: { activo: Boolean(ppp?.ipv4?.addr), ip: ppp?.ipv4?.addr },
            ipAdmin: admin?.ipv4?.addr,
            ipLan: eth?.ipv4?.addr,
            // En router el servicio es ppp0 (rx = bajada); en puente, el radio.
            bytes: { bajada: num(servicio?.stats?.rx_bytes) || 0, subida: num(servicio?.stats?.tx_bytes) || 0 },
            cpu: num(host.cpuload),
        };
    }

    /** Sectores que ve la antena, el más fuerte primero (airOS 6: survey.json.cgi). */
    async escanear(): Promise<Sector[]> {
        const lista = Antena.json<Array<Record<string, string>>>(await this.pedir('/survey.json.cgi')) || [];
        return lista
            .filter((s) => s.essid)
            .map((s) => ({
                ssid: s.essid,
                mac: s.mac,
                senal: Number(s.signal_level),
                ruido: s.noise_level ? Number(s.noise_level) : null,
                frecuencia: s.frequency,
                seguridad: s.encryption || 'none',
            }))
            .sort((a, b) => b.senal - a.senal);
    }

    /** Configuración actual (system.cfg) como texto. */
    async bajarConfiguracion(): Promise<string> {
        const r = await this.pedir('/cfg.cgi');
        const texto = String(r.data || '');
        if (r.status !== 200 || !texto.includes('netconf.')) throw new Error('La antena no entregó su configuración');
        return texto;
    }
    /**
     * Cambia la configuración: baja system.cfg, aplica los cambios (clave → valor;
     * null borra la línea), la sube por system.cgi (con el token de la página) y
     * la aplica con apply.cgi. airOS reinicia sus servicios (~20 s) sin
     * reiniciar el equipo; se espera a que vuelva y se entra otra vez.
     * Probado con LiteBeam M5 v6.3.11.
     */
    async aplicarCambios(cambios: Record<string, string | null>, opciones: { borrar?: string[]; esperar?: boolean } = {}): Promise<void> {
        if (this.version === 8) throw new Error('Configurar airOS 8 todavía no está disponible');
        const actual = await this.bajarConfiguracion();
        const nueva = editarConfiguracion(actual, cambios, opciones.borrar);
        const pagina = String((await this.pedir('/system.cgi')).data || '');
        const token = (pagina.match(/name="token" value="([^"]*)"/) || [])[1] || '';
        await this.pedir('/system.cgi', {
            metodo: 'POST',
            campos: [
                { key: 'token', value: token, type: 'string' },
                { key: 'cfgfile', value: aBase64(nueva), type: 'base64File', fileName: 'system.cfg', contentType: 'application/octet-stream' },
                { key: 'cfgupload', value: 'Upload', type: 'string' },
                { key: 'action', value: 'cfgupload', type: 'string' },
            ],
        });
        const cargada = await this.bajarConfiguracion();
        const falta = Object.entries(cambios).find(([clave, valor]) => valor !== null && !cargada.includes(`\n${clave}=${valor}\n`) && !cargada.startsWith(`${clave}=${valor}\n`));
        if (falta) throw new Error(`La antena no aceptó la configuración (${falta[0]})`);
        await this.pedir('/apply.cgi').catch(() => null);
        if (opciones.esperar !== false) await this.esperarRegreso();
    }

    /**
     * Configuración final del cliente (modo router, PPPoE, administración en la
     * VLAN, LAN para el Mercusys): la arma el servidor y aquí se cambia todo el
     * bloque de red conservando el sector y su clave. Después la antena cambia
     * de IP local (192.168.20.1), así que no se espera a que vuelva aquí.
     */
    async aplicarPlantilla(plantilla: PlantillaAntena | PlantillaInstalacion): Promise<void> {
        await this.aplicarCambios(plantilla.claves, { borrar: plantilla.borrar, esperar: false });
    }

    /** Tras aplicar: espera a que deje de responder y vuelva (máx. ~2 min), y entra. */
    async esperarRegreso(maximoMs = 120000): Promise<void> {
        const inicio = Date.now();
        await esperar(5000);
        while (Date.now() - inicio < maximoMs) {
            if (await this.responde()) {
                if (this.credenciales) {
                    try {
                        await this.entrar(this.credenciales.usuario, this.credenciales.clave);
                        return;
                    } catch {
                        /* aún arrancando su web */
                    }
                } else {
                    return;
                }
            }
            await esperar(3000);
        }
        throw new Error('La antena no volvió después de aplicar la configuración');
    }

    /**
     * Antena de fábrica (ubnt): le pone el usuario y la clave de la empresa,
     * como pide la app de Ubiquiti antes de configurar, y vuelve a entrar con ellos.
     */
    async ponerUsuario(usuario: string, clave: string, claveHash: string): Promise<void> {
        await this.aplicarCambios(
            { 'users.status': 'enabled', 'users.1.status': 'enabled', 'users.1.name': usuario, 'users.1.password': claveHash },
            { esperar: false },
        );
        this.credenciales = { usuario, clave };
        await this.esperarRegreso();
    }

    get usuarioActual(): string | null {
        return this.credenciales?.usuario ?? null;
    }

    /** Cambia la potencia de transmisión (la antena se reconecta ~20 s). */
    async cambiarPotencia(dbm: number): Promise<void> {
        await this.aplicarCambios({ 'radio.1.txpower': String(Math.round(dbm)) });
    }

    /**
     * Enlaza la antena (estación WDS) al sector elegido mandando el formulario
     * Wireless (link.cgi) igual que el navegador: se toman todos los campos que
     * la antena ya trae (incluidos los de su placa) y solo se cambia lo del
     * sector. Editando system.cfg a mano el enlace se caía en el saludo WPA2
     * (grabado desde el navegador el 27 nov: así sí enlaza y se mantiene).
     */
    async conectarSector(
        sector: Sector, claveWifi?: string, radio: { pais?: string; potencia?: number; ieee?: string; anchoCanal?: number } = {},
    ): Promise<void> {
        if (this.version === 8) throw new Error('Configurar airOS 8 todavía no está disponible');
        const abierto = !sector.seguridad || sector.seguridad === 'none';
        if (!abierto && (!claveWifi || claveWifi.length < 8)) throw new Error('Falta la clave WiFi del sector (mínimo 8 caracteres)');
        const pagina = String((await this.pedir('/link.cgi')).data || '');
        const campos = camposDelFormulario(pagina);
        if (!campos.token) throw new Error('La antena no mostró su página Wireless');
        const pais = radio.pais || '511';
        const cambios: Record<string, string> = {
            wmode: 'sta', oldwmode: 'sta', wds_chkbox: 'enabled',
            essid: sector.ssid, hidessid: 'disabled', apmac: sector.mac,
            country: pais, old_country: pais, chan_freq: '0',
            // 11n a 40 MHz: también enlaza con sectores de 20 MHz.
            ieee_mode: radio.ieee || '11naht', chanbw_select: String(radio.anchoCanal ?? 40), chanbw: String(radio.anchoCanal ?? 40),
            dfs: 'on', txpower: String(radio.potencia ?? 5),
            rate_module: 'atheros', rate: campos.rate && campos.rate !== 'undefined' ? campos.rate : '7', rate_auto: 'enabled', mcast_rate: '0',
            security: abierto ? 'none' : sector.seguridad === 'wpa' ? 'wpaaes' : 'wpa2aes',
        };
        if (!abierto) Object.assign(cambios, { wpa_auth: 'WPA-PSK', wpa_key: claveWifi as string });
        // Los que la página deja desactivados no los manda el navegador.
        const fuera = new Set(['cc', 'country_ctrl', 'ieee_mode_select', 'antenna_info', 'obey_regulatory_status', 'channel_scan_list',
            'edit_scan_channels', 'authtype', 'wep_key_length', 'wep_key_type', 'wep_key', 'wep_key_id', 'wpa_eap', 'wpa_inner',
            'wpa_user', 'wpa_ident', 'wpa_passwd', ...(abierto ? ['wpa_auth', 'wpa_key'] : [])]);
        const envio = { ...campos, ...cambios };
        const lista: Campo[] = Object.entries(envio)
            .filter(([nombre, valor]) => !fuera.has(nombre) && valor !== undefined && valor !== 'undefined')
            .map(([key, value]) => ({ key, value: String(value), type: 'string' as const }));
        // Al guardar, airOS reinicia la red (la LAN se apaga un momento): la respuesta puede no llegar.
        await this.pedir('/link.cgi', { metodo: 'POST', campos: lista }).catch(() => null);
        await esperar(3000);
        if (await this.responde()) await this.pedir('/apply.cgi').catch(() => null);
        await this.esperarRegreso(180000);
    }
}

/** Campos de un formulario de airOS con su valor actual (como los mandaría el navegador). */
export function camposDelFormulario(html: string): Record<string, string> {
    const doc = new DOMParser().parseFromString(html, 'text/html');
    const forma = doc.querySelector('form');
    const campos: Record<string, string> = {};
    if (!forma) return campos;
    forma.querySelectorAll('input, select, textarea').forEach((nodo) => {
        const e = nodo as HTMLElement & { name: string };
        const tipo = (e.getAttribute('type') || '').toLowerCase();
        if (!e.name || tipo === 'button' || tipo === 'submit' || tipo === 'file') return;
        if ((tipo === 'checkbox' || tipo === 'radio') && !e.hasAttribute('checked')) return;
        if (e.tagName === 'SELECT') {
            const opcion = e.querySelector('option[selected]') as HTMLOptionElement | null;
            campos[e.name] = opcion ? opcion.value : (e.querySelector('option') as HTMLOptionElement | null)?.value ?? '';
        } else {
            campos[e.name] = e.getAttribute('value') ?? '';
        }
    });
    return campos;
}

function esperar(ms: number) {
    return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function aBase64(texto: string): string {
    const bytes = new TextEncoder().encode(texto);
    let binario = '';
    bytes.forEach((b) => { binario += String.fromCharCode(b); });
    return btoa(binario);
}

/** Cambia, agrega o borra (null) líneas "clave=valor" de un system.cfg, ordenado como airOS. */
export function editarConfiguracion(cfg: string, cambios: Record<string, string | null>, borrar: string[] = []): string {
    const lineas = new Map<string, string>();
    for (const linea of cfg.split(/\r?\n/)) {
        const i = linea.indexOf('=');
        if (i <= 0) continue;
        const clave = linea.slice(0, i);
        // Bloques que se reemplazan completos (ej. "netconf." o "netmode").
        if (borrar.some((p) => clave === p || clave.startsWith(p))) continue;
        lineas.set(clave, linea.slice(i + 1));
    }
    for (const [clave, valor] of Object.entries(cambios)) {
        if (valor === null) lineas.delete(clave);
        else lineas.set(clave, valor);
    }
    return [...lineas.entries()].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([c, v]) => `${c}=${v}`).join('\n') + '\n';
}

export interface EquipoDescubierto {
    ip: string;
    mac: string;
    modelo?: string;
    nombre?: string;
    firmware?: string;
    ssid?: string;
}

function esIpPrivada(ip: string): boolean {
    return /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(ip);
}

/** Equipos Ubiquiti que contestan el descubrimiento (UDP 10001), con la IP que tengan. */
export async function descubrirAntenas(esperaMs = 2500, conocidas: string[] = ['192.168.20.1', IP_DE_FABRICA]): Promise<EquipoDescubierto[]> {
    let equipos: EquipoDescubierto[] = [];
    // Los routers del camino (segundo y tercer salto): la antena del cliente en modo
    // router contesta ahí con su IP, sea cual sea.
    const saltos = await AntenaHttp.saltos().then((r) => (r.ips || []).slice(1).filter(esIpPrivada)).catch(() => [] as string[]);
    try {
        equipos = (await AntenaHttp.descubrir({ esperaMs, ips: [...new Set([...saltos, ...conocidas])] })).equipos || [];
    } catch {
        equipos = [];
    }
    // Si alguna antena tiene apagado el descubrimiento, se prueba su página web.
    const faltan = conocidas.filter((ip) => !equipos.some((e) => e.ip === ip));
    const web = await Promise.all(faltan.map(async (ip) => ((await buscarAntena(ip).catch(() => null)) ? ip : null)));
    for (const ip of web) {
        if (ip) equipos.push({ ip, mac: '', nombre: ip === IP_DE_FABRICA ? 'Antena de fábrica' : 'Antena del cliente' });
    }
    return equipos;
}

/** Pitido para alinear (nativo: sigue con el celular bloqueado). */
export async function iniciarPitido(antena: Antena): Promise<void> {
    await AntenaHttp.iniciarPitido({ url: `${antena.base}/status.cgi`, cookie: antena.cookieDeSesion });
}

export async function detenerPitido(): Promise<void> {
    await AntenaHttp.detenerPitido().catch(() => undefined);
}

/** Busca la antena en la IP de fábrica (HTTP y HTTPS). */
export async function buscarAntena(ip = IP_DE_FABRICA): Promise<Antena | null> {
    for (const https of [true, false]) {
        const antena = new Antena(ip, https);
        if (await antena.responde()) return antena;
    }
    return null;
}

/** Calidad de la señal para alinear (dBm de airOS), con los rangos del dueño. */
export function calidadSenal(dbm: number | null | undefined): { texto: string; tono: 'verde' | 'ambar' | 'rojo' } {
    if (dbm === null || dbm === undefined || Number.isNaN(dbm) || dbm >= 0) return { texto: 'Sin enlace', tono: 'rojo' };
    if (dbm >= -60) return { texto: 'Excelente', tono: 'verde' };
    if (dbm >= -65) return { texto: 'Óptima', tono: 'verde' };
    if (dbm >= -70) return { texto: 'Aceptable: ajusta la antena', tono: 'ambar' };
    return { texto: 'Débil: mueve la antena', tono: 'rojo' };
}

export type NivelInstalacion = 'excelente' | 'optima' | 'regular' | 'mala';

/**
 * Veredicto en palabras para el técnico, con la señal, el CCQ y la capacidad
 * airMAX (si el sector no usa airMAX, la capacidad viene en 0 y no cuenta).
 * Gana el peor de los tres.
 */
export function veredictoInstalacion(e: Pick<EstadoAntena, 'enlazada' | 'senal' | 'ccq' | 'capacidadAirmax' | 'calidadAirmax'>): {
    nivel: NivelInstalacion; texto: string; consejo: string;
} {
    if (!e.enlazada || e.senal === null || e.senal === undefined || e.senal >= 0) {
        return { nivel: 'mala', texto: 'Sin enlace', consejo: 'La antena no está conectada al sector.' };
    }
    const orden: NivelInstalacion[] = ['excelente', 'optima', 'regular', 'mala'];
    // Manda la señal (rangos del dueño): -60 o mejor excelente, -65 óptima, -70 aceptable, peor débil.
    let i = e.senal >= -60 ? 0 : e.senal >= -65 ? 1 : e.senal >= -70 ? 2 : 3;
    // Un CCQ realmente malo (con tráfico) baja un nivel.
    if (e.ccq && e.ccq > 0 && e.ccq < 60) i = Math.min(3, i + 1);
    const nivel = orden[i];
    const textos: Record<NivelInstalacion, [string, string]> = {
        excelente: ['Excelente', 'Rango ideal: el equipo da su máximo desempeño.'],
        optima: ['Óptima', 'Buen equilibrio entre potencia y claridad: máximo ancho de banda.'],
        regular: ['Aceptable', 'Funciona, pero puede variar la velocidad con carga: ajusta la antena poco a poco.'],
        mala: ['Débil', 'Conexión intermitente y lenta: apunta mejor a la torre o prueba otro sector.'],
    };
    return { nivel, texto: textos[nivel][0], consejo: textos[nivel][1] };
}

export interface ResultadoPrueba {
    muestras: number;
    senal: number;
    ccq: number | null;
    capacidad: number | null;
    phyBajada: number;
    phySubida: number;
    /** Mbps reales estimados que pasa el enlace (con lo que se pierde en el aire). */
    bajadaMbps: number;
    subidaMbps: number;
    nivel: NivelInstalacion;
    texto: string;
    consejo: string;
}

/**
 * Prueba de calidad del enlace: promedia varias lecturas y estima lo que pasa
 * de verdad. En airMAX 802.11n se aprovecha ~60 % de la velocidad del enlace
 * (PHY), y eso baja con el CCQ (paquetes que se repiten).
 */
export function evaluarEnlace(lecturas: EstadoAntena[], planMbps: number): ResultadoPrueba | null {
    const validas = lecturas.filter((l) => l.enlazada && l.senal !== null && l.senal !== undefined);
    if (validas.length === 0) return null;
    const promedio = (valores: Array<number | null | undefined>) => {
        const nums = valores.filter((v): v is number => typeof v === 'number' && !Number.isNaN(v) && v > 0);
        return nums.length ? nums.reduce((a, b) => a + b, 0) / nums.length : null;
    };
    const senal = Math.round(validas.reduce((a, l) => a + (l.senal as number), 0) / validas.length);
    const ccq = promedio(validas.map((l) => l.ccq));
    const capacidad = promedio(validas.map((l) => l.capacidadAirmax));
    const phyBajada = promedio(validas.map((l) => l.rxMbps)) ?? 0;
    const phySubida = promedio(validas.map((l) => l.txMbps)) ?? 0;
    const factor = 0.6 * ((ccq ?? 100) / 100);
    const bajadaMbps = Math.round(phyBajada * factor * 10) / 10;
    const subidaMbps = Math.round(phySubida * factor * 10) / 10;
    const peor = Math.min(bajadaMbps, subidaMbps);
    const nivel: NivelInstalacion = peor >= planMbps * 2 ? 'excelente' : peor >= planMbps * 1.3 ? 'optima' : peor >= planMbps ? 'regular' : 'mala';
    const textos: Record<NivelInstalacion, [string, string]> = {
        excelente: ['Excelente', `El enlace pasa de sobra el plan de ${planMbps} Mb.`],
        optima: ['Óptima', `El enlace aguanta el plan de ${planMbps} Mb con margen.`],
        regular: ['Regular', `Apenas alcanza el plan de ${planMbps} Mb: mejora la alineación.`],
        mala: ['Mala', `No alcanza el plan de ${planMbps} Mb: alinea mejor o cambia de sector.`],
    };
    return {
        muestras: validas.length, senal, ccq: ccq === null ? null : Math.round(ccq),
        capacidad: capacidad === null ? null : Math.round(capacidad), phyBajada: Math.round(phyBajada), phySubida: Math.round(phySubida),
        bajadaMbps, subidaMbps, nivel, texto: textos[nivel][0], consejo: textos[nivel][1],
    };
}


// --------------------------------------------------------------- sectores
// Clientes por sector (lo sabe el servidor por airOS de cada AP). Se guarda en
// el celular cuando hay internet para usarlo en la instalación sin internet.

export interface InfoSector {
    nombre: string;
    ssid: string;
    /** MHz, ej. 5745 */
    frecuencia: number | null;
    clientes: number | null;
}

const CLAVE_SECTORES = 'sectores-del-sistema';
export const SECTOR_CASI_LLENO = 18;
export const SECTOR_SATURADO = 25;

const mhz = (texto: string | number | null | undefined): number | null => {
    const n = parseFloat(String(texto ?? '').replace(',', '.'));
    if (Number.isNaN(n)) return null;
    return n < 100 ? Math.round(n * 1000) : Math.round(n); // "5.745" GHz o "5745 MHz"
};

type NodoArbol = { tipo?: string; nombre?: string; ssid?: string | null; frecuencia?: string | null; estaciones?: number | null };

/** Junta los AP del árbol de la red (/red-inalambrica/arbol) y los guarda. */
export function guardarSectoresDelSistema(arbol: unknown): InfoSector[] {
    const sectores: InfoSector[] = [];
    const vistos = new Set<string>();
    // Los AP cuelgan de hijos, router.equipos, etc.: se recorre todo el árbol.
    const visitar = (valor: unknown) => {
        if (Array.isArray(valor)) {
            valor.forEach(visitar);
            return;
        }
        if (!valor || typeof valor !== 'object') return;
        const nodo = valor as NodoArbol;
        if (nodo.tipo === 'ap' && nodo.ssid) {
            const clave = `${nodo.ssid}|${nodo.frecuencia}|${nodo.nombre}`;
            if (!vistos.has(clave)) {
                vistos.add(clave);
                sectores.push({ nombre: nodo.nombre || nodo.ssid, ssid: nodo.ssid, frecuencia: mhz(nodo.frecuencia), clientes: nodo.estaciones ?? null });
            }
        }
        Object.values(valor).forEach(visitar);
    };
    visitar(arbol);
    localStorage.setItem(CLAVE_SECTORES, JSON.stringify({ en: new Date().toISOString(), sectores }));
    return sectores;
}

export function sectoresGuardados(): InfoSector[] {
    try {
        return (JSON.parse(localStorage.getItem(CLAVE_SECTORES) || '{}').sectores as InfoSector[]) || [];
    } catch {
        return [];
    }
}

/** El AP del sistema que corresponde a un sector escaneado (mismo SSID y frecuencia ±10 MHz). */
export function infoDeSector(sector: Sector, conocidos: InfoSector[]): InfoSector | null {
    const f = mhz(sector.frecuencia);
    const mismos = conocidos.filter((c) => c.ssid === sector.ssid);
    return mismos.find((c) => f !== null && c.frecuencia !== null && Math.abs(c.frecuencia - f) <= 10) || (mismos.length === 1 ? mismos[0] : null);
}

/** Capacidad real estimada con una lectura: ~60 % de la velocidad del enlace, por el CCQ. */
export function capacidadEstimada(e: EstadoAntena): { bajada: number; subida: number } | null {
    if (!e.enlazada || !e.rxMbps || !e.txMbps) return null;
    const factor = 0.6 * ((e.ccq || 100) / 100);
    return { bajada: Math.round(e.rxMbps * factor), subida: Math.round(e.txMbps * factor) };
}
