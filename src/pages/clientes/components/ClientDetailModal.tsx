import {
    Fragment,
    useState,
    useEffect,
    type ComponentType,
    type ReactNode,
} from 'react';
import { abrirAntena, abrirEquipo } from '@/utils/accesoRemoto';
import AntenaModoRouter from '@/pages/technician/AntenaModoRouter';
import { Dialog, Transition } from '@headlessui/react';
import client from '@/api/axios';
import { toast } from 'react-hot-toast';
import {
    XMarkIcon,
    ClipboardDocumentIcon, DocumentTextIcon, IdentificationIcon,
    PencilSquareIcon, PlusIcon, MapPinIcon,
    CheckCircleIcon, SignalIcon, PhoneIcon, ChatBubbleLeftRightIcon
} from '@heroicons/react/24/outline';
import type { Cliente } from '@/types';
import type { ClientService } from '@/types/services';
import { openNativeMap } from '@/utils/nativeActions';
import ClientServicesPanel from './ClientServicesPanel';
import CambiarIpModal from './CambiarIpModal';
import { nombreFormaCobro } from '@/utils/formaCobro';
import './client-detail-sheet.css';
import { useDeslizarParaCerrar } from '@/components/ui/useDeslizarParaCerrar';
import { apiErrorMessage } from '@/utils/apiError';
import { NOMBRE_MODO, modoRouter } from '@/utils/accesoRed';
import PotenciaEnVivo from './PotenciaEnVivo';
import ConsumoCliente from './ConsumoCliente';
import MiRedCliente from './MiRedCliente';

interface Props {
    isOpen: boolean;
    onClose: () => void;
    cliente: { id: number } | null;
    onEditSuccess?: () => void;
}

interface NamedItem {
    id: number;
    nombre: string;
    tipo_seguridad?: string;
}

interface NapItem extends NamedItem {
    capacidad?: number;
    zona_nombre?: string | null;
    olt_nombre?: string | null;
    router_id?: number | null;
    router_nombre?: string | null;
}

interface OltItem extends NamedItem {
    tecnologia?: string;
}

interface EquipmentItem {
    id: number;
    identificador: string;
    tecnologia?: string;
    estado?: string;
}

interface DetailedClient extends Omit<Cliente, 'estado'> {
    estado: string;
    olt?: OltItem;
    onu_asignada?: EquipmentItem;
    tipo_conexion?: 'fibra' | 'radio';
    ip_antena?: string | null;
}

interface ClientInvoice {
    id: number;
    servicio_id?: number | null;
    estado: string;
    concepto?: string;
    detalles?: string;
    mes_correspondiente?: string;
    tipo_factura?: string;
    es_prorrateada?: boolean;
    tipo_facturacion_snapshot?: string;
    es_promesa_activa?: boolean;
    fecha_promesa_pago?: string;
    periodo_desde?: string;
    periodo_hasta?: string;
    dias_facturados?: number;
    dias_periodo?: number;
    dias_con_servicio?: number;
    dias_sin_servicio?: number;
    ajuste_suspension?: number;
    cargos_adicionales_total?: number;
    monto_servicio_original?: number;
    total?: number;
    saldo_pendiente?: number;
    fecha_emision?: string;
    fecha_vencimiento?: string;
    fecha_limite_corte?: string;
    afecta_corte?: boolean;
}

interface CommercialService {
    estado?: string;
    tipo_facturacion?: string;
    ciclo_facturacion?: string;
    plan_nombre?: string;
    plantilla_nombre?: string;
    fecha_instalacion?: string;
    fecha_activacion?: string;
    fecha_fin_periodo_gratis?: string;
    fecha_inicio_cobro?: string;
    proxima_facturacion?: string;
    dia_vencimiento?: number;
    dia_pago?: number;
    dias_tolerancia?: number;
    plantilla_dias_tolerancia?: number;
    meses_gratis?: number;
    politica_prorrateo?: string;
}

interface DebtSummary {
    saldo_pendiente_total?: number;
    facturas_abiertas?: number;
    proximo_corte?: string;
}

interface CommercialSummary {
    servicio_actual?: CommercialService;
    factura_actual?: ClientInvoice;
    resumen_deuda?: DebtSummary;
}

interface DetailTileProps {
    label: string;
    value?: ReactNode;
    highlight?: boolean;
    danger?: boolean;
    copy?: boolean;
    onClick?: () => void;
}

interface StatusPillProps {
    label: string;
    value?: ReactNode;
    className?: string;
}

interface SectionCardProps {
    title: string;
    icon: ComponentType<{ className?: string }>;
    children: ReactNode;
}

interface InfoRowProps {
    label: string;
    value?: ReactNode;
    copy?: boolean;
}

function classNames(...classes: string[]) {
    return classes.filter(Boolean).join(' ')
}

// Estilos Flat
const flatInputClass = "w-full min-h-12 bg-slate-100 dark:bg-slate-800/60 text-slate-900 dark:text-slate-100 text-base sm:text-sm rounded-2xl focus:ring-2 focus:ring-blue-500 focus:bg-white dark:focus:bg-slate-900 block p-4 outline-none transition-all duration-200 placeholder:text-slate-400 border border-transparent";
const disabledInputClass = "w-full min-h-12 bg-slate-50 dark:bg-slate-900/30 text-slate-500 dark:text-slate-500 text-base sm:text-sm rounded-2xl block p-4 outline-none cursor-not-allowed border border-transparent";
const labelClass = "block text-[11px] font-bold text-slate-500 dark:text-slate-400 mb-2 pl-1 select-none";

export default function ClientDetailModal({ isOpen, onClose, cliente: clienteInicial, onEditSuccess }: Props) {
    const { panelRef, deslizar } = useDeslizarParaCerrar<HTMLDivElement>(onClose);
    const [cliente, setCliente] = useState<DetailedClient | null>(null);
    const [isEditing, setIsEditing] = useState(false);
    const [addingSaldo, setAddingSaldo] = useState(false);
    const [montoSaldo, setMontoSaldo] = useState('');
    const [facturas, setFacturas] = useState<ClientInvoice[]>([]);
    const [servicios, setServicios] = useState<ClientService[]>([]);
    const [ipService, setIpService] = useState<ClientService | null>(null);
    const [serviciosAdicionales, setServiciosAdicionales] = useState<Array<{id:number; nombre:string; precio_mensual:number; periodicidad:'mensual'|'unico'; activo:boolean; servicio_id?:number}>>([]);
    const [resumenComercial, setResumenComercial] = useState<CommercialSummary | null>(null);
    const [activeTab, setActiveTab] = useState<'resumen' | 'servicios' | 'red' | 'facturas' | 'consumo' | 'mired' | 'instalacion'>('resumen'); // FACTURACION_ISP_V2_CLIENT_DETAIL_TABS_FRONTEND // FACTURACION_ISP_V2_CLIENT_DETAIL_FRONTEND
    const [loadingData, setLoadingData] = useState(false);
    const [isManualInvoiceOpen, setIsManualInvoiceOpen] = useState(false);
    const [manualInvoiceData, setManualInvoiceData] = useState({
        servicio_id: '',
        concepto: '',
        monto: '',
        descripcion: '',
        fecha_vencimiento: new Date().toISOString().slice(0, 10),
        afecta_corte: false,
        numero_cuotas: '1',
        periodicidad: 'mensual',
    });

    // CATALOGOS
    const [routers, setRouters] = useState<NamedItem[]>([]);
    const [zonas, setZonas] = useState<NamedItem[]>([]);
    const [plantillas, setPlantillas] = useState<NamedItem[]>([]);
    const [naps, setNaps] = useState<NapItem[]>([]);
    const [olts, setOlts] = useState<OltItem[]>([]);
    const [puertosOcupados, setPuertosOcupados] = useState<{ puerto_nap: number; nombre: string; id: number }[]>([]);

    const [isSwapOpen, setIsSwapOpen] = useState(false);
    const [swapData, setSwapData] = useState({ nuevo_inventario_id: '', estado_vieja_onu: 'CON_FALLA' });
    const [equiposDisponibles, setEquiposDisponibles] = useState<EquipmentItem[]>([]);
    const [onuParaActivar, setOnuParaActivar] = useState('');
    const [activando, setActivando] = useState(false);

    const [formData, setFormData] = useState({
        nombre: '', cedula: '', telefono: '', telefono_codi: '', direccion: '',
        plantilla_id: 0, zona_id: 0, router_id: 0, plan_id: 0,
        ip_asignada: '', mac_address: '', user_pppoe: '', pass_pppoe: '',
        olt_id: 0, caja_nap_id: 0, puerto_nap: 0,
        latitud: '', longitud: '', identificador_onu: '',
        tipo_conexion: 'fibra' as 'fibra' | 'radio', ip_antena: ''
    });

    const napsUrl = (
        zonaId: number,
        routerId: number,
        oltId: number,
    ) => {
        const params = new URLSearchParams();
        if (zonaId) params.set('zona_id', String(zonaId));
        if (routerId) params.set('router_id', String(routerId));
        if (oltId) params.set('olt_id', String(oltId));
        return `/infraestructura/naps?${params.toString()}`;
    };

    useEffect(() => {
        if (isOpen && clienteInicial?.id) {
            cargarDatosCompletos(clienteInicial.id);
            setIsEditing(false);
            setAddingSaldo(false);
            setResumenComercial(null);
            setActiveTab('resumen');
            setIsSwapOpen(false);
            setIsManualInvoiceOpen(false);
            setManualInvoiceData({
                servicio_id: '',
                concepto: '',
                monto: '',
                descripcion: '',
                fecha_vencimiento: new Date().toISOString().slice(0, 10),
                afecta_corte: false,
                numero_cuotas: '1',
                periodicidad: 'mensual',
            });
        }
    }, [isOpen, clienteInicial]);

    const cargarDatosCompletos = async (id: number) => {
        setLoadingData(true);
        try {
            const [resCliente, resFacturas, resResumen, resServicios, resAdicionales] = await Promise.all([
                client.get<DetailedClient>(`/clientes/${id}`),
                client.get<{ items?: ClientInvoice[] } | ClientInvoice[]>(`/finanzas/listado-completo?cliente_id=${id}`),
                client.get<CommercialSummary>(`/clientes/${id}/resumen-comercial`).catch(() => ({ data: null })),
                client.get<ClientService[]>(`/servicios/cliente/${id}`).catch(() => ({ data: [] as ClientService[] })),
                client.get(`/finanzas/servicios-adicionales?cliente_id=${id}`).catch(() => ({ data: [] })),
            ]);
            setCliente(resCliente.data);
            setResumenComercial(resResumen.data || null);
            setServicios(resServicios.data);
            setServiciosAdicionales(resAdicionales.data);
            const itemsFacturas = resFacturas.data?.items || resFacturas.data || [];
            setFacturas(Array.isArray(itemsFacturas) ? itemsFacturas : []);
        } catch {
            toast.error("Error cargando detalles");
        } finally {
            setLoadingData(false);
        }
    };

    const cargarCatalogos = async () => {
        try {
            // Evaluamos la zona inicial del cliente para pre-cargar las NAPs exactas
            const zonaActual = cliente?.zona_id || cliente?.zona?.id || 0;
            const routerActual = cliente?.router_id || cliente?.router?.id || 0;
            const oltActual = cliente?.olt_id || cliente?.olt?.id || 0;
            const reqNaps = zonaActual 
                ? client.get(napsUrl(zonaActual, routerActual, oltActual))
                : Promise.resolve({ data: [] });

            const [resRouters, resZonas, resPlantillas, resOlts, resInventario, resNaps] = await Promise.all([
                client.get('network/routers/'),
                client.get('zonas/'),
                client.get('configuracion/plantillas-facturacion/'),
                client.get('olts/'),
                client.get('/inventario/?estado=DISPONIBLE'),
                reqNaps // <--- Se carga en paralelo con el resto
            ]);

            setRouters(Array.isArray(resRouters.data) ? resRouters.data : []);
            setZonas(Array.isArray(resZonas.data) ? resZonas.data : []);
            setPlantillas(Array.isArray(resPlantillas.data) ? resPlantillas.data : []);
            setOlts(Array.isArray(resOlts.data) ? resOlts.data : []);
            setEquiposDisponibles(Array.isArray(resInventario.data) ? resInventario.data : []);
            setNaps(Array.isArray(resNaps.data) ? resNaps.data : []); // <--- Se asigna inmediatamente
        } catch {
            toast.error("Error cargando listas de configuración"); 
        }
    };

    const toggleEditMode = () => {
        if (!isEditing && cliente) {
            cargarCatalogos();
            setFormData({
                nombre: cliente.nombre || '', cedula: cliente.cedula || '',
                telefono: cliente.telefono || '', telefono_codi: cliente.telefono_codi || '', direccion: cliente.direccion || '',
                plantilla_id: cliente.plantilla?.id || 0, zona_id: cliente.zona?.id || 0,
                router_id: cliente.router?.id || 0, plan_id: cliente.plan?.id || 0,
                ip_asignada: cliente.ip_asignada || '', user_pppoe: cliente.user_pppoe || '', pass_pppoe: cliente.pass_pppoe || '',
                mac_address: cliente.mac_address || '',
                olt_id: cliente.olt?.id || 0, caja_nap_id: cliente.caja_nap?.id || 0, puerto_nap: cliente.puerto_nap || 0,
                latitud: cliente.latitud ? cliente.latitud.toString() : '', longitud: cliente.longitud ? cliente.longitud.toString() : '',
                identificador_onu: cliente.onu_asignada?.identificador || '',
                tipo_conexion: cliente.tipo_conexion === 'radio' ? 'radio' : 'fibra', ip_antena: cliente.ip_antena || ''
            });
            setIsEditing(true);
        } else {
            setIsEditing(false);
        }
    };

    const handleInputChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement>) => {
        const { name, value } = e.target;
        const parsedValue = name.includes('_id') || name === 'puerto_nap' ? Number(value) : value;

        setFormData(prev => {
            const updated = { ...prev, [name]: parsedValue };
            
            // Si cambian de Zona, borramos la Caja y el Puerto seleccionados
            if (['zona_id', 'router_id', 'olt_id'].includes(name)) {
                updated.caja_nap_id = 0;
                updated.puerto_nap = 0;
            }
            if (name === 'caja_nap_id') {
                updated.puerto_nap = 0;
            }
            return updated;
        });

        if (['zona_id', 'router_id', 'olt_id'].includes(name)) {
            const zonaId = Number(
                name === 'zona_id' ? parsedValue : formData.zona_id,
            );
            const routerId = Number(
                name === 'router_id' ? parsedValue : formData.router_id,
            );
            const oltId = Number(
                name === 'olt_id' ? parsedValue : formData.olt_id,
            );
            if (zonaId) {
                client.get(napsUrl(zonaId, routerId, oltId))
                    .then(res => setNaps(Array.isArray(res.data) ? res.data : []))
                    .catch(() => setNaps([]));
            } else {
                setNaps([]);
            }
        }
    };

    // Consulta de puertos ocupados
    useEffect(() => {
        if (formData.caja_nap_id && isEditing) {
            client.get(`/infraestructura/naps/${formData.caja_nap_id}/detalles`)
                .then(res => setPuertosOcupados(Array.isArray(res.data) ? res.data : [])).catch(() => setPuertosOcupados([]));
        } else { setPuertosOcupados([]); }
    }, [formData.caja_nap_id, isEditing]);

    const handleGuardar = async () => {
        if (!cliente) return;
        const load = toast.loading("Guardando...");
        try {
            const payload: Record<string, unknown> = {
                ...formData,
                mac_address: formData.mac_address || null,
                ip_antena: formData.ip_antena.trim() || null,
                latitud: formData.latitud ? parseFloat(formData.latitud) : null,
                longitud: formData.longitud ? parseFloat(formData.longitud) : null
            };
            delete payload.plan_id;
            await client.put(`/clientes/${cliente.id}`, payload);
            toast.success("Información Actualizada", { id: load });
            cargarDatosCompletos(cliente.id);
            setIsEditing(false);
            if (onEditSuccess) onEditSuccess();
        } catch (error) {
            toast.error(apiErrorMessage(error, "Error al guardar"), { id: load });
        }
    };

    const handleAgregarSaldo = async () => {
        if (!cliente || !montoSaldo || Number(montoSaldo) <= 0) return;
        const load = toast.loading("Abonando...");
        try {
            const nuevoSaldo = (cliente.saldo_a_favor || 0) + Number(montoSaldo);
            await client.put(`/clientes/${cliente.id}`, { ...cliente, saldo_a_favor: nuevoSaldo });
            toast.success(`Abonado: $${montoSaldo}`, { id: load });
            setCliente({ ...cliente, saldo_a_favor: nuevoSaldo });
            setAddingSaldo(false); setMontoSaldo('');
            if (onEditSuccess) onEditSuccess();
        } catch { toast.error("Error al abonar", { id: load }); }
    };

    const handleCaptureGPS = () => {
        if (!navigator.geolocation) return toast.error("GPS no soportado");
        const loadId = toast.loading("Obteniendo ubicación...");
        navigator.geolocation.getCurrentPosition(
            (pos) => {
                setFormData(prev => ({ ...prev, latitud: pos.coords.latitude.toString(), longitud: pos.coords.longitude.toString() }));
                toast.success("Ubicación lista", { id: loadId });
            },
            () => toast.error("Error GPS", { id: loadId }),
            { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 }
        );
    };

    const abrirModalSwap = () => {
        setIsSwapOpen(true);
        setSwapData({ nuevo_inventario_id: '', estado_vieja_onu: 'CON_FALLA' });
    };

    const handleProcesarSwap = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!cliente || !swapData.nuevo_inventario_id) return;
        const load = toast.loading("Procesando...");
        try {
            const { data } = await client.post<{ wifi: { red: string; clave: string; clave_nueva: boolean; aviso?: boolean } | null }>(`/clientes/${cliente.id}/cambiar-onu`, {
                nuevo_inventario_id: Number(swapData.nuevo_inventario_id),
                estado_vieja_onu: swapData.estado_vieja_onu
            });
            // La ONU nueva se configura sola; si no se conocía su contraseña, va una nueva que hay que darle al cliente.
            toast.success(
                data.wifi?.clave_nueva
                    ? `ONU vinculada. WiFi nuevo para el cliente: ${data.wifi.red} · ${data.wifi.clave}${data.wifi.aviso ? ' (se le manda por WhatsApp al quedar)' : ''}`
                    : `ONU vinculada${data.wifi ? `; se configura sola con su WiFi ${data.wifi.red}` : ''}`,
                { id: load, duration: data.wifi?.clave_nueva ? 20000 : 6000 },
            );
            setIsSwapOpen(false);
            setIsEditing(false); 
            cargarDatosCompletos(cliente.id);
            if (onEditSuccess) onEditSuccess();
        } catch { toast.error("Error en cambio", { id: load }); }
    };

    // Cliente cancelado que regresa: mismo contrato, plan, PPPoE e IP; MikroTik
    // vuelve a crear su acceso. Si su ONU ya se recogió (o se eligió otra), va la elegida.
    const handleActivar = async () => {
        if (!cliente) return;
        const sinOnu = !cliente.onu_asignada;
        if (sinOnu && !onuParaActivar) {
            toast.error('Elige la ONU que se le instala');
            return;
        }
        const onu = equiposDisponibles.find(eq => String(eq.id) === onuParaActivar)?.identificador || cliente.onu_asignada?.identificador;
        if (!window.confirm(`¿Activar a ${cliente.nombre} con la ONU ${onu}?\n\nConserva su contrato, plan, PPPoE e IP. El MikroTik vuelve a crear su acceso.`)) return;
        setActivando(true);
        try {
            const { data } = await client.post<{ mikrotik_estado?: string }>(`/clientes/${cliente.id}/reactivar`, onuParaActivar ? { onu_id: Number(onuParaActivar) } : {});
            if (data.mikrotik_estado === 'error') toast.error('Cliente activado, pero el MikroTik requiere revisión', { duration: 8000 });
            else toast.success('Cliente activado');
            setOnuParaActivar('');
            setIsEditing(false);
            cargarDatosCompletos(cliente.id);
            if (onEditSuccess) onEditSuccess();
        } catch (error: unknown) {
            toast.error(apiErrorMessage(error, 'No se pudo activar'), { duration: 8000 });
        } finally {
            setActivando(false);
        }
    };

    const renderPuertoOptions = () => {
        if (!formData.caja_nap_id) return null;
        const caja = naps.find(n => n.id === Number(formData.caja_nap_id));
        const capacidad = caja?.capacidad || 16;
        const options = [];
        for (let i = 1; i <= capacidad; i++) {
            const ocupante = puertosOcupados.find(p => p.puerto_nap === i && p.id !== cliente?.id);
            // En la misma caja, elegir un puerto ocupado intercambia lugares.
            const mismaCaja = Number(formData.caja_nap_id) === cliente?.caja_nap?.id && !!cliente?.puerto_nap;
            const texto = !ocupante ? `Pto. ${i} (Libre)`
                : mismaCaja ? `Pto. ${i} · ${ocupante.nombre} (intercambiar)`
                : `Pto. ${i} (Ocupado: ${ocupante.nombre})`;
            options.push(<option key={i} value={i} disabled={!!ocupante && !mismaCaja}>{texto}</option>);
        }
        return options;
    };

    const handleAbrirMapa = () => {
        if (!cliente || !openNativeMap({
            latitude: cliente.latitud,
            longitude: cliente.longitud,
            address: cliente.direccion,
            label: cliente.nombre,
        })) {
            toast.error("El cliente no tiene ubicación GPS: captúrala en Editar o desde la app del técnico");
        }
    };

    const copiarTexto = async (valor?: unknown) => {
        if (!valor || valor === 'N/A') return;
        try {
            await navigator.clipboard.writeText(String(valor));
            toast.success("Copiado");
        } catch {
            toast.error("No se pudo copiar");
        }
    };

    const getFacturaTitulo = (f: ClientInvoice) => {
        return f?.concepto || f?.detalles || f?.mes_correspondiente || `Factura #${f?.id || ''}`;
    };

    const handleManualInvoiceChange = (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement>) => {
        const { name, value, type } = e.target;
        const checked = (e.target as HTMLInputElement).checked;

        setManualInvoiceData(prev => ({
            ...prev,
            [name]: type === 'checkbox' ? checked : value,
        }));
    };

    const handleCrearFacturaManual = async (e: React.FormEvent) => {
        e.preventDefault();
        if (!cliente) return;

        const monto = Number(manualInvoiceData.monto || 0);
        if (!manualInvoiceData.concepto.trim()) {
            toast.error("El concepto es obligatorio");
            return;
        }

        if (monto <= 0) {
            toast.error("El monto debe ser mayor a cero");
            return;
        }

        const load = toast.loading("Guardando servicio adicional...");
        try {
            await client.post('/finanzas/servicios-adicionales', {
                cliente_id: cliente.id,
                servicio_id: manualInvoiceData.servicio_id ? Number(manualInvoiceData.servicio_id) : null,
                nombre: manualInvoiceData.concepto.trim(),
                precio_mensual: monto,
                fecha_inicio: manualInvoiceData.fecha_vencimiento || new Date().toISOString().slice(0, 10),
                afecta_corte: manualInvoiceData.afecta_corte,
                activo: true,
                periodicidad: manualInvoiceData.periodicidad,
            });

            toast.success('Cobro adicional agregado', { id: load });
            setIsManualInvoiceOpen(false);
            setManualInvoiceData({
                servicio_id: '',
                concepto: '',
                monto: '',
                descripcion: '',
                fecha_vencimiento: new Date().toISOString().slice(0, 10),
                afecta_corte: false,
                numero_cuotas: '1',
                periodicidad: 'mensual',
            });

            await cargarDatosCompletos(cliente.id);
            if (onEditSuccess) onEditSuccess();
        } catch (error: unknown) {
            toast.error(apiErrorMessage(error, "Error guardando servicio adicional"), { id: load });
        }
    };

    const tecOltActual = olts.find(o => o.id === formData.olt_id)?.tecnologia?.toUpperCase() || null;
    const equiposCompatibles = formData.olt_id ? equiposDisponibles.filter(eq => tecOltActual ? eq.tecnologia?.toUpperCase() === tecOltActual : true) : [];
    const routerSeleccionado = routers.find(r => r.id === formData.router_id);
    // Lo define el router: PPPoE, DHCP o IP fija.
    const tipoAcceso = modoRouter(routerSeleccionado?.tipo_seguridad || cliente?.router?.tipo_seguridad);
    const isPPPoE = tipoAcceso === 'pppoe';
    const esAntena = (isEditing ? formData.tipo_conexion : cliente?.tipo_conexion) === 'radio';

    const servicioActual = resumenComercial?.servicio_actual || null;
    const facturaActual = resumenComercial?.factura_actual || facturas.find((f) => ['pendiente', 'vencida'].includes(f.estado)) || facturas[0] || null;
    const resumenDeuda = resumenComercial?.resumen_deuda || null;

    const formatDate = (value?: string | number | Date | null) => {
        if (!value) return 'N/A';
        try {
            const date = new Date(`${value}`.slice(0, 10) + 'T00:00:00');
            return date.toLocaleDateString('es-MX', { year: 'numeric', month: 'short', day: '2-digit' });
        } catch {
            return String(value);
        }
    };

    const formatMoney = (value?: unknown) => {
        const numberValue = Number(value || 0);
        return numberValue.toLocaleString('es-MX', { style: 'currency', currency: 'MXN' });
    };

    const estadoVisual = (estado?: string) => {
        const normalizado = (estado || 'N/A').toLowerCase();
        if (normalizado === 'activo' || normalizado === 'pagada') return 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-300';
        if (normalizado === 'suspendido' || normalizado === 'vencida') return 'bg-rose-100 text-rose-700 dark:bg-rose-900/30 dark:text-rose-300';
        if (normalizado === 'pendiente') return 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-300';
        return 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300';
    };

    const tieneFacturaActual = Boolean(facturaActual?.id);

    const detalleTabs = [
        { id: 'resumen', label: 'Resumen' },
        { id: 'servicios', label: `Servicios (${servicios.length})` },
        { id: 'red', label: 'Red' },
        { id: 'facturas', label: 'Facturas' },
        { id: 'consumo', label: 'Consumo' },
        { id: 'mired', label: 'Mi red' },
    ] as const;

    return (
        <Transition appear show={isOpen} as={Fragment}>
            <Dialog as="div" className="relative z-50" onClose={onClose}>
                <Transition.Child as={Fragment} enter="ease-out duration-300" enterFrom="opacity-0" enterTo="opacity-100" leave="ease-in duration-200" leaveFrom="opacity-100" leaveTo="opacity-0">
                    <div className="fixed inset-0 bg-slate-900/60 dark:bg-[#000]/70 backdrop-blur-sm" />
                </Transition.Child>

                <div className="fixed inset-0 flex items-end sm:items-center justify-center p-0 sm:p-4">
                    <Dialog.Panel ref={panelRef} {...deslizar} className="client-detail-panel w-full h-[94dvh] sm:h-[88vh] sm:max-w-5xl bg-fondo dark:bg-slate-950 sm:rounded-[2rem] rounded-t-[2rem] flex flex-col relative overflow-hidden shadow-2xl">
                        {/* ================= HEADER BOTTOM SHEET ================= */}
                        <div className="client-sheet-header">
                            <div className="client-sheet-top">
                                {!loadingData && !isEditing && cliente ? (
                                    <button type="button" onClick={toggleEditMode} aria-label="Editar cliente" className="client-round-button">
                                        <PencilSquareIcon className="h-5 w-5" />
                                    </button>
                                ) : <span className="h-11 w-11" />}
                                <div className="client-sheet-handle sm:invisible" />
                                <button type="button" onClick={onClose} aria-label="Cerrar" className="client-close-button client-round-button">
                                    <XMarkIcon className="h-5 w-5" />
                                </button>
                            </div>

                            {loadingData ? (
                                <div className="flex flex-col items-center gap-2 pb-2">
                                    <div className="client-avatar animate-pulse bg-slate-200 dark:bg-slate-800" />
                                    <div className="h-6 w-48 animate-pulse rounded-xl bg-slate-200 dark:bg-slate-800" />
                                </div>
                            ) : isEditing ? (
                                <input type="text" name="nombre" aria-label="Nombre" value={formData.nombre} onChange={handleInputChange} className="client-header-name-input" />
                            ) : (
                                <div className="client-header-center">
                                    <div className="client-avatar">{cliente?.nombre?.charAt(0).toUpperCase() || 'C'}</div>
                                    <h2 className="client-header-title">
                                        {cliente?.nombre || 'Cliente'}
                                        {cliente?.nombre && (
                                            <button type="button" onClick={() => copiarTexto(cliente.nombre)} title="Copiar nombre" aria-label="Copiar nombre" className="ml-1 inline-flex rounded-lg p-1 align-middle text-[#a1a1aa] transition hover:text-blue-500">
                                                <ClipboardDocumentIcon className="h-4 w-4" />
                                            </button>
                                        )}
                                    </h2>
                                    <p className="client-header-sub">
                                        {cliente?.cedula ? `Contrato ${cliente.cedula}` : 'Sin contrato'}{cliente?.zona?.nombre ? ` · ${cliente.zona.nombre}` : ''}
                                    </p>
                                    <div className="client-tags">
                                        <span className={classNames('client-tag', cliente?.estado === 'activo' ? 'client-tag--ok' : 'client-tag--danger')}>
                                            {cliente?.estado === 'activo' ? 'Activo' : (cliente?.estado || 'N/A')}
                                        </span>
                                        <span className="client-tag">Instalado {formatDate(servicioActual?.fecha_instalacion || cliente?.created_at)}</span>
                                    </div>
                                </div>
                            )}
                        </div>

                        {/* ================= SCROLL CONTENT ================= */}
                        <div className="client-scroll-body flex-1 overflow-y-auto p-4 sm:p-6 pb-8 space-y-5 scrollbar-hide">
                            {!loadingData && !isEditing && cliente && (
                                <div className="client-contact-actions">
                                    {cliente.telefono && (
                                        <>
                                            <a href={`tel:${cliente.telefono}`} className="client-contact-action client-contact-action--call">
                                                <PhoneIcon className="h-5 w-5" />
                                                <span>Llamar</span>
                                            </a>
                                            <a
                                                href={`https://wa.me/${cliente.telefono.replace(/\D/g, '')}`}
                                                target="_blank"
                                                rel="noreferrer"
                                                className="client-contact-action client-contact-action--whatsapp"
                                            >
                                                <ChatBubbleLeftRightIcon className="h-5 w-5" />
                                                <span>WhatsApp</span>
                                            </a>
                                        </>
                                    )}
                                    {((cliente.latitud != null && cliente.longitud != null) || cliente.direccion) && (
                                        <button type="button" onClick={handleAbrirMapa} className="client-contact-action client-contact-action--map">
                                            <MapPinIcon className="h-5 w-5" />
                                            <span>Ubicación</span>
                                        </button>
                                    )}
                                </div>
                            )}

                            {!loadingData && !isEditing && cliente && (
                                <div className="client-tabs-shell">
                                    <div className="client-tabs-row">
                                        {detalleTabs.map((tab) => (
                                            <button
                                                key={tab.id}
                                                onClick={() => setActiveTab(tab.id)}
                                                className={classNames(
                                                    "client-tab-button",
                                                    activeTab === tab.id && "client-tab-button--active"
                                                )}
                                            >
                                                {tab.label}
                                            </button>
                                        ))}
                                    </div>
                                </div>
                            )}

                            {!loadingData && !isEditing && cliente && activeTab === 'resumen' && (
                                <SectionCard title="Resumen del cliente" icon={CheckCircleIcon}>
                                    <div className="grid grid-cols-1 sm:grid-cols-2 sm:gap-x-8">
                                        <DetailTile label="Fecha instalación" value={formatDate(servicioActual?.fecha_instalacion || cliente?.created_at)} highlight />
                                        <DetailTile label="Número de contrato" value={cliente?.cedula || 'N/A'} copy />
                                        <DetailTile label="Teléfono" value={cliente?.telefono || 'N/A'} copy />
                                        <DetailTile label="Zona" value={cliente?.zona?.nombre || 'N/A'} />
                                        <DetailTile label="Plan" value={servicioActual?.plan_nombre || cliente?.plan?.nombre || 'N/A'} />
                                        <DetailTile label="IP asignada" value={cliente?.ip_asignada || 'DHCP'} highlight copy onClick={cliente?.ip_asignada ? () => void abrirEquipo(cliente.ip_asignada || '') : undefined} />
                                        <DetailTile label="Conexión" value={cliente?.tipo_conexion === 'radio' ? '📡 Radioenlace' : '⚡ Fibra óptica'} />
                                        {cliente?.tipo_conexion === 'radio'
                                            ? <DetailTile label="IP de la antena" value={cliente?.ip_antena || 'Sin IP'} copy onClick={cliente?.ip_antena ? () => void abrirAntena(cliente.id) : undefined} />
                                            : <DetailTile label="ONU serial" value={cliente?.onu_asignada?.identificador || 'Sin equipo'} copy />}
                                        <DetailTile label="Dirección" value={cliente?.direccion || 'N/A'} />
                                    </div>
                                    {cliente.tipo_conexion === 'radio' && cliente.ip_antena && (
                                        <div className="mt-3">
                                            <AntenaModoRouter clienteId={cliente.id} ipAntena={cliente.ip_antena} />
                                        </div>
                                    )}
                                </SectionCard>
                            )}

                            {!loadingData && !isEditing && cliente && activeTab === 'mired' && (
                                <MiRedCliente clienteId={cliente.id} />
                            )}

                            {!loadingData && !isEditing && cliente && activeTab === 'consumo' && (
                                <ConsumoCliente clienteId={cliente.id} nombre={cliente.nombre} />
                            )}

                            {!loadingData && !isEditing && cliente && activeTab === 'servicios' && (
                                <SectionCard title="Servicios del cliente" icon={SignalIcon}>
                                    <ClientServicesPanel
                                        clientId={cliente.id}
                                        onChanged={() => {
                                            void cargarDatosCompletos(cliente.id);
                                            onEditSuccess?.();
                                        }}
                                    />
                                </SectionCard>
                            )}

                            {!loadingData && !isEditing && cliente && activeTab === 'facturas' && (
                                <SectionCard title="Resumen de facturación" icon={DocumentTextIcon}>
                                    <div className="grid grid-cols-1 sm:grid-cols-2 sm:gap-x-8">
                                        <DetailTile label="Saldo pendiente" value={formatMoney(resumenDeuda?.saldo_pendiente_total || facturaActual?.saldo_pendiente)} danger={Number(resumenDeuda?.saldo_pendiente_total || facturaActual?.saldo_pendiente || 0) > 0} />
                                        <DetailTile label="Saldo a favor" value={formatMoney(cliente?.saldo_a_favor || 0)} />
                                        <DetailTile label="Estado factura" value={facturaActual?.estado || 'N/A'} danger={facturaActual?.estado === 'vencida'} />
                                        <DetailTile label="Próxima facturación" value={formatDate(servicioActual?.proxima_facturacion)} highlight />
                                        <DetailTile label="Fecha de corte" value={formatDate(resumenDeuda?.proximo_corte || facturaActual?.fecha_limite_corte)} danger={facturaActual?.estado === 'vencida'} />
                                        <DetailTile label="Periodo actual" value={tieneFacturaActual ? `${formatDate(facturaActual?.periodo_desde)} - ${formatDate(facturaActual?.periodo_hasta)}` : 'Sin factura actual'} />
                                    </div>
                                </SectionCard>
                            )}

                            {addingSaldo && !isEditing && (
                                <div className="p-4 bg-white dark:bg-[#0f1115] rounded-[1.5rem] shadow-sm flex gap-3">
                                    <input type="number" placeholder="Monto a abonar..." className="flex-1 bg-slate-100 dark:bg-slate-800/50 rounded-xl px-4 text-sm font-bold outline-none focus:ring-2 focus:ring-emerald-500" value={montoSaldo} onChange={e => setMontoSaldo(e.target.value)} />
                                    <button onClick={handleAgregarSaldo} className="bg-emerald-500 text-white px-5 py-3 rounded-xl text-xs font-black shadow-md">Abonar</button>
                                </div>
                            )}

                            {isEditing && cliente?.estado === 'cancelado' && (
                                <section aria-label="Activar cliente cancelado" className="rounded-[1.5rem] border border-emerald-200 bg-emerald-50 p-4 dark:border-emerald-500/20 dark:bg-emerald-900/10">
                                    <p className="text-sm font-black text-emerald-800 dark:text-emerald-300">Cliente cancelado</p>
                                    <p className="mt-1 text-[11px] font-medium text-emerald-700 dark:text-emerald-400">
                                        Al activarlo conserva su contrato, plan, PPPoE e IP, y el MikroTik vuelve a crear su acceso.
                                    </p>
                                    <div className="mt-3 flex flex-col gap-2 sm:flex-row">
                                        <select
                                            aria-label="ONU para activar"
                                            value={onuParaActivar}
                                            onChange={(event) => setOnuParaActivar(event.target.value)}
                                            className={flatInputClass}
                                        >
                                            <option value="">{cliente.onu_asignada ? `Su ONU actual (${cliente.onu_asignada.identificador})` : 'Elegir ONU que se le instala...'}</option>
                                            {equiposDisponibles
                                                .filter(eq => !tecOltActual || eq.tecnologia?.toUpperCase() === tecOltActual)
                                                .map(eq => <option key={eq.id} value={eq.id}>{eq.identificador}</option>)}
                                        </select>
                                        <button
                                            type="button"
                                            disabled={activando}
                                            onClick={() => void handleActivar()}
                                            className="shrink-0 rounded-2xl bg-emerald-600 px-5 py-3 text-xs font-semibold text-white disabled:opacity-50"
                                        >
                                            {activando ? 'Activando...' : 'Activar'}
                                        </button>
                                    </div>
                                </section>
                            )}

                            {(isEditing || activeTab === 'instalacion') && (
                                <Fragment>
                            {/* SECCIÓN 1: CONTACTO */}
                            <SectionCard title="Contacto y Ubicación" icon={IdentificationIcon}>
                                {isEditing ? (
                                    <div className="space-y-4">
                                        <div>
                                            <label className={labelClass}>Número de contrato / ID (Solo Lectura)</label>
                                            <input value={formData.cedula} disabled className={disabledInputClass} />
                                        </div>
                                        <div>
                                            <label className={labelClass}>Teléfono</label>
                                            <input name="telefono" value={formData.telefono} onChange={handleInputChange} className={flatInputClass} type="tel" />
                                        </div>
                                        <div>
                                            <label className={labelClass}>Celular CoDi (app de su banco)</label>
                                            <input name="telefono_codi" value={formData.telefono_codi} onChange={handleInputChange} className={flatInputClass} type="tel" inputMode="numeric" placeholder="Se llena solo al pagar por CoDi" />
                                        </div>
                                        <div className="grid grid-cols-2 gap-3">
                                            <div>
                                                <label className={labelClass}>Zona</label>
                                                <select name="zona_id" value={formData.zona_id} onChange={handleInputChange} className={flatInputClass}><option value={0}>Elegir...</option>{zonas.map(z => <option key={z.id} value={z.id}>{z.nombre}</option>)}</select>
                                            </div>
                                            <div>
                                                <label className={labelClass}>Plantilla</label>
                                                <select name="plantilla_id" value={formData.plantilla_id} onChange={handleInputChange} className={flatInputClass}><option value={0}>Elegir...</option>{plantillas.map(p => <option key={p.id} value={p.id}>{p.nombre}</option>)}</select>
                                            </div>
                                        </div>
                                        <div>
                                            <label className={labelClass}>Dirección</label>
                                            <textarea name="direccion" value={formData.direccion} onChange={handleInputChange} rows={2} className={`${flatInputClass} resize-none`} />
                                        </div>
                                        <div className="p-4 bg-slate-50 dark:bg-slate-900/30 rounded-2xl border border-slate-200/50 dark:border-slate-800/50">
                                            <div className="flex justify-between items-center mb-3">
                                                <span className="text-xs font-black text-slate-500">Coordenadas</span>
                                                <button type="button" onClick={handleCaptureGPS} className="text-[10px] bg-slate-200 dark:bg-slate-800 px-3 py-1.5 rounded-lg font-bold">Usar Mi GPS</button>
                                            </div>
                                            <div className="flex gap-2">
                                                <input name="latitud" placeholder="Lat" value={formData.latitud} onChange={handleInputChange} className="w-full bg-white dark:bg-slate-800 p-3 rounded-xl text-xs font-mono outline-none focus:ring-1 focus:ring-blue-500" />
                                                <input name="longitud" placeholder="Lon" value={formData.longitud} onChange={handleInputChange} className="w-full bg-white dark:bg-slate-800 p-3 rounded-xl text-xs font-mono outline-none focus:ring-1 focus:ring-blue-500" />
                                            </div>
                                        </div>
                                    </div>
                                ) : (
                                    <div className="divide-y divide-slate-100 dark:divide-slate-800/50">
                                        <InfoRow label="Número de contrato" value={cliente?.cedula || 'N/A'} copy />
                                        <InfoRow label="Teléfono" value={cliente?.telefono || 'N/A'} copy />
                                        {cliente?.telefono_codi && <InfoRow label="Celular CoDi" value={cliente.telefono_codi} copy />}
                                        <InfoRow label="Zona" value={cliente?.zona?.nombre || 'N/A'} />
                                        <InfoRow label="Dirección" value={cliente?.direccion || 'N/A'} />
                                        {((cliente?.latitud != null && cliente?.longitud != null) || cliente?.direccion) && (
                                            <div className="pt-4 mt-2">
                                                <button onClick={handleAbrirMapa} className="w-full py-3 bg-blue-50 dark:bg-blue-900/20 text-blue-600 dark:text-blue-400 rounded-xl text-sm font-bold flex justify-center items-center gap-2"><MapPinIcon className="w-5 h-5"/> Abrir ubicación</button>
                                            </div>
                                        )}
                                    </div>
                                )}
                            </SectionCard>

                                </Fragment>
                            )}

                            {(isEditing || activeTab === 'red') && (
                                <Fragment>
                            {/* SECCIÓN 2: RED */}
                            <SectionCard title="Infraestructura y Red" icon={SignalIcon}>
                                {isEditing ? (
                                    <div className="space-y-4">
                                        <div className="grid grid-cols-2 gap-3">
                                            <div>
                                                <label className={labelClass} htmlFor="tipo_conexion">Conexión</label>
                                                <select id="tipo_conexion" name="tipo_conexion" value={formData.tipo_conexion} onChange={handleInputChange} className={flatInputClass}>
                                                    <option value="fibra">⚡ Fibra óptica</option>
                                                    <option value="radio">📡 Radioenlace (antena)</option>
                                                </select>
                                            </div>
                                            {formData.tipo_conexion === 'radio' && (
                                                <div>
                                                    <label className={labelClass} htmlFor="ip_antena">IP de la antena</label>
                                                    <input id="ip_antena" name="ip_antena" value={formData.ip_antena} onChange={handleInputChange} placeholder="192.168.1.20" inputMode="decimal" className={`${flatInputClass} font-mono`} />
                                                </div>
                                            )}
                                        </div>
                                        {!esAntena && <div><label className={labelClass}>OLT Central</label><select name="olt_id" value={formData.olt_id} onChange={handleInputChange} className={flatInputClass}><option value={0}>Seleccionar OLT...</option>{olts.map(o => <option key={o.id} value={o.id}>{o.nombre}</option>)}</select></div>}
                                        
                                        <div className="grid grid-cols-2 gap-3">
                                            <div>
                                                <label className={labelClass}>Caja NAP</label>
                                                <select name="caja_nap_id" value={formData.caja_nap_id} onChange={handleInputChange} className={formData.zona_id ? flatInputClass : disabledInputClass} disabled={!formData.zona_id}>
                                                    {!formData.zona_id ? (
                                                        <option value={0}>Elige Zona primero...</option>
                                                    ) : (
                                                        <>
                                                            <option value={0}>Ninguna</option>
                                                            {naps.map(n => (
                                                                <option key={n.id} value={n.id}>
                                                                    {n.nombre}
                                                                    {n.router_nombre ? ` · ${n.router_nombre}` : ''}
                                                                    {n.olt_nombre ? ` · ${n.olt_nombre}` : ''}
                                                                </option>
                                                            ))}
                                                        </>
                                                    )}
                                                </select>
                                            </div>
                                            <div>
                                                <label className={labelClass}>Puerto NAP</label>
                                                <select name="puerto_nap" value={formData.puerto_nap} onChange={handleInputChange} className={formData.caja_nap_id ? flatInputClass : disabledInputClass} disabled={!formData.caja_nap_id}>
                                                    <option value={0}>Seleccionar...</option>
                                                    {renderPuertoOptions()}
                                                </select>
                                            </div>
                                        </div>

                                        <div>
                                            <label className={labelClass}>Equipo ONU</label>
                                            {cliente?.onu_asignada ? (
                                                <div className="flex justify-between items-center bg-slate-100 dark:bg-slate-800 p-4 rounded-2xl">
                                                    <span className="font-mono text-sm font-bold">{cliente.onu_asignada.identificador}</span>
                                                    <button type="button" onClick={abrirModalSwap} className="text-[10px] bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400 px-3 py-1.5 rounded-lg font-bold">Cambiar</button>
                                                </div>
                                            ) : (
                                                <select name="identificador_onu" value={formData.identificador_onu} onChange={handleInputChange} className={formData.olt_id ? flatInputClass : disabledInputClass} disabled={!formData.olt_id}>
                                                    {!formData.olt_id ? <option value="">Selecciona OLT primero...</option> : <><option value="">Vincular desde inventario...</option>{equiposCompatibles.map(eq => <option key={eq.id} value={eq.identificador}>{eq.identificador}</option>)}</>}
                                                </select>
                                            )}
                                        </div>
                                        <hr className="border-slate-200 dark:border-slate-800 my-4"/>
                                        <div>
                                            <label className={labelClass}>IP del servicio</label>
                                            {servicios.filter((sv) => sv.estado !== 'cancelado').map((sv) => (
                                                <div key={sv.id} className="mb-2 flex justify-between items-center gap-3 bg-slate-100 dark:bg-slate-800 p-4 rounded-2xl">
                                                    <span className="min-w-0 text-sm">
                                                        <span className="font-mono font-bold">{sv.ip_asignada || 'Sin IP'}</span>
                                                        {servicios.length > 1 && <span className="ml-2 text-xs text-slate-500">{sv.alias}</span>}
                                                    </span>
                                                    {sv.red_id ? (
                                                        <button type="button" onClick={() => setIpService(sv)} className="shrink-0 text-[10px] bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300 px-3 py-1.5 rounded-lg font-bold">Cambiar</button>
                                                    ) : (
                                                        <span className="shrink-0 text-[10px] text-slate-500">Sin red asignada</span>
                                                    )}
                                                </div>
                                            ))}
                                            {ipService && cliente && (
                                                <CambiarIpModal
                                                    service={ipService}
                                                    onClose={() => setIpService(null)}
                                                    onChanged={() => void cargarDatosCompletos(cliente.id)}
                                                />
                                            )}
                                        </div>
                                        <div><label className={labelClass}>Router Concentrador</label><select name="router_id" value={formData.router_id} onChange={handleInputChange} className={flatInputClass}><option value={0}>Seleccionar...</option>{routers.map(r => <option key={r.id} value={r.id}>{r.nombre}</option>)}</select></div>
                                        <div className="rounded-2xl border border-blue-200 bg-blue-50 p-4 dark:border-blue-500/20 dark:bg-blue-900/10">
                                            <p className="text-xs font-black text-blue-700 dark:text-blue-300">
                                                El plan se administra por domicilio
                                            </p>
                                            <p className="mt-1 text-[11px] font-medium text-blue-600 dark:text-blue-400">
                                                Así cada servicio conserva su propio MikroTik, precio y facturación.
                                            </p>
                                            <button
                                                type="button"
                                                onClick={() => {
                                                    setIsEditing(false);
                                                    setActiveTab('servicios');
                                                }}
                                                className="mt-3 rounded-xl bg-blue-600 px-4 py-2 text-xs font-black text-white"
                                            >
                                                Ir a Servicios para cambiarlo
                                            </button>
                                        </div>
                                        {isPPPoE && (
                                            <div className="grid grid-cols-2 gap-3">
                                                <div><label className={labelClass}>User PPPoE</label><input name="user_pppoe" value={formData.user_pppoe} onChange={handleInputChange} className={flatInputClass} /></div>
                                                <div><label className={labelClass}>Pass PPPoE</label><input name="pass_pppoe" value={formData.pass_pppoe} onChange={handleInputChange} className={flatInputClass} /></div>
                                            </div>
                                        )}
                                        {tipoAcceso === 'estatica' && (
                                            <p className="rounded-xl bg-blue-50 p-3 text-[11px] font-medium text-blue-700 dark:bg-blue-500/10 dark:text-blue-300">
                                                IP fija: la IP va puesta en el equipo del cliente; el MikroTik solo le pone la velocidad con una cola.
                                            </p>
                                        )}
                                        {(tipoAcceso === 'dhcp' || esAntena) && (
                                            <div>
                                                <label className={labelClass}>{esAntena ? 'MAC de la WAN de la antena' : 'MAC WAN/CPE vista por MikroTik'}</label>
                                                <input name="mac_address" value={formData.mac_address} onChange={handleInputChange} placeholder="AA:BB:CC:DD:EE:FF" className={flatInputClass} />
                                                <p className="mt-2 text-[11px] text-blue-600 dark:text-blue-400">No uses aquí el serial GPON de la ONU.</p>
                                            </div>
                                        )}
                                    </div>
                                ) : (
                                    <div className="grid grid-cols-1 gap-y-3">
                                        <div className="grid grid-cols-1 sm:grid-cols-2 sm:gap-x-8">
                                            <DetailTile label="OLT" value={cliente?.olt?.nombre || 'N/A'} />
                                            <DetailTile label="Caja NAP" value={`${cliente?.caja_nap?.nombre || 'N/A'}${cliente?.puerto_nap ? ` (Pto. ${cliente.puerto_nap})` : ''}`} />
                                            <DetailTile label="Concentrador" value={cliente?.router?.nombre || 'N/A'} />
                                            <DetailTile label="Acceso" value={NOMBRE_MODO[tipoAcceso]} />
                                        </div>
                                        {cliente?.id && cliente?.olt && cliente?.onu_asignada && (
                                            <PotenciaEnVivo clienteId={cliente.id} />
                                        )}
                                        {isPPPoE && (
                                            <div className="grid grid-cols-1 sm:grid-cols-2 sm:gap-x-8">
                                                <DetailTile label="Usuario PPPoE" value={cliente?.user_pppoe || 'N/A'} copy />
                                                <DetailTile label="Contraseña PPPoE" value={cliente?.pass_pppoe || 'N/A'} copy />
                                            </div>
                                        )}
                                        {(tipoAcceso === 'dhcp' || esAntena) && (
                                            <DetailTile label={esAntena ? 'MAC WAN de la antena' : 'MAC WAN/CPE'} value={cliente?.mac_address || 'N/A'} copy />
                                        )}
                                    </div>
                                )}
                            </SectionCard>


                                </Fragment>
                            )}

                            {/* SECCIÓN NUEVA: SERVICIO Y FACTURACIÓN ISP V2 */}
                            {!isEditing && activeTab === 'facturas' && (
                                <SectionCard title="Servicio y Facturación" icon={DocumentTextIcon}>
                                    {servicioActual ? (
                                        <div className="space-y-4">
                                            <div className="flex flex-wrap gap-2">
                                                <StatusPill label="Cliente" value={cliente?.estado || 'N/A'} className={estadoVisual(cliente?.estado)} />
                                                <StatusPill label="Servicio" value={servicioActual.estado || 'N/A'} className={estadoVisual(servicioActual.estado)} />
                                                <StatusPill label="Tipo" value={servicioActual.tipo_facturacion || 'N/A'} className="bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300" />
                                                <StatusPill label="Paga" value={nombreFormaCobro(servicioActual.ciclo_facturacion)} className="bg-violet-100 text-violet-700 dark:bg-violet-900/30 dark:text-violet-300" />
                                            </div>

                                            <div className="grid grid-cols-1 sm:grid-cols-2 sm:gap-x-8">
                                                <DetailTile label="Plan" value={servicioActual.plan_nombre || cliente?.plan?.nombre || 'N/A'} />
                                                <DetailTile label="Plantilla" value={servicioActual.plantilla_nombre || cliente?.plantilla?.nombre || 'N/A'} />
                                                <DetailTile label="Instalación" value={formatDate(servicioActual.fecha_instalacion)} />
                                                <DetailTile label="Activación" value={formatDate(servicioActual.fecha_activacion)} />
                                                <DetailTile label="Fin periodo gratis" value={formatDate(servicioActual.fecha_fin_periodo_gratis)} />
                                                <DetailTile label="Inicio de cobro" value={formatDate(servicioActual.fecha_inicio_cobro)} />
                                                <DetailTile label="Próxima facturación" value={formatDate(servicioActual.proxima_facturacion)} highlight />
                                                <DetailTile label="Día de pago / corte" value={`Día ${(servicioActual.ciclo_facturacion === 'aniversario' ? servicioActual.dia_vencimiento : servicioActual.dia_pago || servicioActual.dia_vencimiento) || 'N/A'} + ${servicioActual.dias_tolerancia ?? servicioActual.plantilla_dias_tolerancia ?? 0} días`} />
                                                <DetailTile label="Meses gratis" value={`${servicioActual.meses_gratis ?? 0}`} />
                                                <DetailTile label="Prorrateo" value={servicioActual.politica_prorrateo || 'N/A'} />
                                            </div>
                                        </div>
                                    ) : (
                                        <p className="text-sm text-center font-bold text-slate-400 py-4">Sin servicio comercial asociado.</p>
                                    )}
                                </SectionCard>
                            )}

                            {/* SECCIÓN NUEVA: FACTURA ACTUAL Y CORTE */}
                            {!isEditing && activeTab === 'facturas' && (
                                <SectionCard title="Factura actual y corte" icon={ClipboardDocumentIcon}>
                                    {tieneFacturaActual ? (
                                        <div className="space-y-4">
                                            <div className="flex flex-wrap gap-2">
                                                <StatusPill label="Factura" value={facturaActual.estado || 'N/A'} className={estadoVisual(facturaActual.estado)} />
                                                <StatusPill
                                                    label="Tipo"
                                                    value={facturaActual.tipo_factura === 'manual' ? 'Cargo manual' : facturaActual.es_prorrateada ? 'Prorrateo' : 'Ciclo normal'}
                                                    className={facturaActual.tipo_factura === 'manual' ? 'bg-cyan-100 text-cyan-700 dark:bg-cyan-900/30 dark:text-cyan-300' : facturaActual.es_prorrateada ? 'bg-fuchsia-100 text-fuchsia-700 dark:bg-fuchsia-900/30 dark:text-fuchsia-300' : 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300'}
                                                />
                                                <StatusPill label="Modalidad" value={facturaActual.tipo_facturacion_snapshot || servicioActual?.tipo_facturacion || 'N/A'} className="bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-300" />
                                                {facturaActual.es_promesa_activa && (
                                                    <StatusPill label="Promesa" value={`Hasta ${formatDate(facturaActual.fecha_promesa_pago)}`} className="bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-300" />
                                                )}
                                            </div>

                                            <div className="grid grid-cols-1 sm:grid-cols-2 sm:gap-x-8">
                                                <DetailTile label="Periodo" value={`${formatDate(facturaActual.periodo_desde)} - ${formatDate(facturaActual.periodo_hasta)}`} highlight />
                                                <DetailTile label="Días facturados" value={`${facturaActual.dias_facturados || 0} de ${facturaActual.dias_periodo || 0}`} />
                                                <DetailTile label="Días con servicio" value={String(facturaActual.dias_con_servicio ?? facturaActual.dias_facturados ?? 0)} />
                                                <DetailTile label="Días sin servicio" value={String(facturaActual.dias_sin_servicio ?? 0)} danger={Number(facturaActual.dias_sin_servicio || 0) > 0} />
                                                <DetailTile label="Mensualidad original" value={formatMoney(facturaActual.monto_servicio_original)} />
                                                <DetailTile label="Ajuste por suspensión" value={`-${formatMoney(facturaActual.ajuste_suspension)}`} highlight={Number(facturaActual.ajuste_suspension || 0) > 0} />
                                                <DetailTile label="Cargos adicionales" value={formatMoney(facturaActual.cargos_adicionales_total)} />
                                                <DetailTile label="Total factura" value={formatMoney(facturaActual.total)} />
                                                <DetailTile label="Saldo pendiente" value={formatMoney(facturaActual.saldo_pendiente)} danger={Number(facturaActual.saldo_pendiente || 0) > 0} />
                                                <DetailTile label="Vencimiento" value={formatDate(facturaActual.fecha_vencimiento)} />
                                                <DetailTile label="Fecha de corte" value={formatDate(facturaActual.fecha_limite_corte)} danger={facturaActual.estado === 'vencida'} />
                                            </div>

                                            {Number(resumenDeuda?.saldo_pendiente_total || 0) > 0 && (
                                                <div className="rounded-2xl bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-500/20 p-4">
                                                    <p className="text-xs font-semibold text-amber-600 dark:text-amber-300">Resumen de deuda</p>
                                                    <p className="text-sm font-black text-amber-700 dark:text-amber-200">
                                                        {resumenDeuda.facturas_abiertas || 0} factura(s) abierta(s) · {formatMoney(resumenDeuda.saldo_pendiente_total)}
                                                    </p>
                                                </div>
                                            )}
                                        </div>
                                    ) : (
                                        <p className="text-sm text-center font-bold text-slate-400 py-4">Sin factura actual.</p>
                                    )}
                                </SectionCard>
                            )}

                            {/* SECCIÓN 3: FACTURAS */}
                            {!isEditing && activeTab === 'facturas' && (
                                <SectionCard title="Últimas Facturas" icon={DocumentTextIcon}>
                                    <div className="flex justify-end mb-4">
                                        <button
                                            type="button"
                                            onClick={() => setIsManualInvoiceOpen(true)}
                                            className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white text-[11px] font-semibold shadow-sm active:scale-95 transition"
                                        >
                                            <PlusIcon className="w-4 h-4" />
                                            Servicios adicionales
                                        </button>
                                    </div>

                                    {facturas.length === 0 ? (
                                        <p className="text-sm text-center font-bold text-slate-400 py-4">Sin facturas generadas.</p>
                                    ) : (
                                        <div className="space-y-3">
                                            {facturas.slice(0, 8).map((f) => (
                                                <div key={f.id} className="flex justify-between items-start gap-3 p-4 bg-slate-50 dark:bg-slate-900/30 rounded-2xl border border-slate-100 dark:border-slate-800/60">
                                                    <div className="min-w-0">
                                                        <div className="flex flex-wrap items-center gap-2 mb-1">
                                                            <p className="text-[13px] font-black text-slate-800 dark:text-slate-200 break-words">{getFacturaTitulo(f)}</p>
                                                            {f.tipo_factura === 'manual' && (
                                                                <span className="text-xs font-semibold px-2 py-0.5 rounded-md bg-cyan-100 text-cyan-700 dark:bg-cyan-900/30 dark:text-cyan-300">
                                                                    Cargo manual
                                                                </span>
                                                            )}
                                                            {f.es_promesa_activa && (
                                                                <span className="text-xs font-semibold px-2 py-0.5 rounded-md bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-300">
                                                                    Promesa hasta {formatDate(f.fecha_promesa_pago)}
                                                                </span>
                                                            )}
                                                        </div>
                                                        <p className="text-[11px] text-slate-400">
                                                            Emitida: {formatDate(f.fecha_emision)} · Vence: {formatDate(f.fecha_vencimiento)}
                                                        </p>
                                                        {f.tipo_factura === 'manual' && (
                                                            <p className="text-[10px] text-slate-400 mt-1">
                                                                {f.afecta_corte ? 'Afecta corte del servicio' : 'No afecta corte del servicio'}
                                                            </p>
                                                        )}
                                                    </div>
                                                    <div className="text-right shrink-0">
                                                        <p className="text-sm font-black">{formatMoney(f.total)}</p>
                                                        <p className={classNames("text-[11px] font-black", Number(f.saldo_pendiente || 0) > 0 ? "text-rose-600 dark:text-rose-300" : "text-emerald-600 dark:text-emerald-300")}>
                                                            Pendiente: {formatMoney(f.saldo_pendiente)}
                                                        </p>
                                                        <span className={classNames(
                                                            "text-[9px] font-black uppercase px-2 py-1 rounded-md mt-1 inline-block",
                                                            f.estado === 'pagada'
                                                                ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400'
                                                                : f.estado === 'vencida'
                                                                    ? 'bg-rose-100 text-rose-700 dark:bg-rose-900/30 dark:text-rose-400'
                                                                    : 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400'
                                                        )}>{f.estado}</span>
                                                    </div>
                                                </div>
                                            ))}
                                        </div>
                                    )}
                                </SectionCard>
                            )}
                        </div>

                        {/* ================= ACCIONES DE EDICIÓN ================= */}
                        {!loadingData && isEditing && (
                            <div className="absolute bottom-4 left-4 right-4 sm:left-auto sm:right-8 sm:w-auto z-40 flex gap-2">
                                <div className="flex w-full gap-2 bg-slate-900/80 dark:bg-white/10 backdrop-blur-xl p-2 rounded-full shadow-2xl">
                                    <button onClick={toggleEditMode} className="flex-1 sm:w-32 bg-slate-700 dark:bg-slate-800 text-white py-3.5 rounded-full text-[11px] font-bold">
                                        Cancelar
                                    </button>
                                    <button onClick={handleGuardar} className="flex-1 sm:w-40 bg-blue-600 text-white py-3.5 rounded-full text-[11px] font-bold shadow-lg">
                                        Guardar Datos
                                    </button>
                                </div>
                            </div>
                        )}

</Dialog.Panel>
                </div>
            </Dialog>

            {/* MODAL SERVICIOS ADICIONALES */}
            <Transition appear show={isManualInvoiceOpen} as={Fragment}>
                <Dialog as="div" className="relative z-[100]" onClose={() => setIsManualInvoiceOpen(false)}>
                    <div className="fixed inset-0 bg-slate-900/40 dark:bg-black/60 backdrop-blur-sm" />
                    <div className="fixed inset-0 flex items-center justify-center p-4">
                        <Dialog.Panel className="w-full max-w-md bg-white dark:bg-[#0f1115] rounded-[2rem] p-6 shadow-2xl">
                            <div className="flex items-start justify-between gap-3 mb-5">
                                <div>
                                    <h3 className="font-black text-lg text-slate-800 dark:text-white">Servicios adicionales</h3>
                                    <p className="text-xs text-slate-500 dark:text-slate-400 font-bold mt-1">
                                        TV, IPTV u otro servicio mensual dentro de la factura única.
                                    </p>
                                </div>
                                <button type="button" onClick={() => setIsManualInvoiceOpen(false)} className="p-2 rounded-xl text-slate-400 hover:bg-slate-100 dark:hover:bg-slate-800">
                                    <XMarkIcon className="w-5 h-5" />
                                </button>
                            </div>

                            {serviciosAdicionales.length > 0 && (
                                <div className="space-y-2 mb-5 max-h-40 overflow-y-auto">
                                    {serviciosAdicionales.map(item => (
                                        <div key={item.id} className="flex items-center justify-between gap-3 p-3 rounded-xl bg-slate-50 dark:bg-slate-800/60">
                                            <div>
                                                <p className="text-sm font-black">{item.nombre}</p>
                                                <p className="text-xs text-slate-500">${Number(item.precio_mensual).toFixed(2)} · {item.periodicidad === 'mensual' ? 'Mensual' : 'Un solo cobro'} · {item.activo ? 'Activo' : 'Finalizado'}</p>
                                            </div>
                                            {item.activo && <button type="button" onClick={async () => { await client.delete(`/finanzas/servicios-adicionales/${item.id}`); toast.success('Servicio cancelado'); if (cliente) await cargarDatosCompletos(cliente.id); }} className="text-xs font-black text-rose-600">Cancelar</button>}
                                        </div>
                                    ))}
                                </div>
                            )}

                            <form onSubmit={handleCrearFacturaManual} className="space-y-4">
                                <div>
                                    <label className={labelClass}>Servicio / domicilio</label>
                                    <select
                                        name="servicio_id"
                                        value={manualInvoiceData.servicio_id}
                                        onChange={handleManualInvoiceChange}
                                        className={flatInputClass}
                                        required={servicios.length > 1}
                                    >
                                        <option value="">
                                            {servicios.length > 1 ? 'Seleccionar servicio...' : 'Servicio principal'}
                                        </option>
                                        {servicios.map((servicio) => (
                                            <option key={servicio.id} value={servicio.id}>
                                                {servicio.alias} · {servicio.direccion || `Servicio #${servicio.id}`}
                                            </option>
                                        ))}
                                    </select>
                                    {servicios.length > 1 && (
                                        <p className="mt-2 text-[10px] font-bold text-amber-600 dark:text-amber-300">
                                            Obligatorio porque este cliente tiene varios domicilios.
                                        </p>
                                    )}
                                </div>
                                <div>
                                    <label className={labelClass}>Nombre del servicio o concepto</label>
                                    <input
                                        name="concepto"
                                        value={manualInvoiceData.concepto}
                                        onChange={handleManualInvoiceChange}
                                        className={flatInputClass}
                                        placeholder="Ej: IPTV, instalación de cámara, equipo..."
                                        required
                                    />
                                </div>

                                <div>
                                    <label className={labelClass}>Modalidad de cobro</label>
                                    <select name="periodicidad" value={manualInvoiceData.periodicidad} onChange={handleManualInvoiceChange} className={flatInputClass}>
                                        <option value="mensual">Mensual — se agrega cada mes</option>
                                        <option value="unico">Un solo cobro — se agrega una vez</option>
                                    </select>
                                </div>

                                <div className="grid grid-cols-2 gap-3">
                                    <div>
                                        <label className={labelClass}>Precio mensual</label>
                                        <input
                                            name="monto"
                                            type="number"
                                            min="0"
                                            step="0.01"
                                            value={manualInvoiceData.monto}
                                            onChange={handleManualInvoiceChange}
                                            className={flatInputClass}
                                            placeholder="0.00"
                                            required
                                        />
                                    </div>
                                    <div>
                                        <label className={labelClass}>Fecha de inicio</label>
                                        <input
                                            name="fecha_vencimiento"
                                            type="date"
                                            value={manualInvoiceData.fecha_vencimiento}
                                            onChange={handleManualInvoiceChange}
                                            className={flatInputClass}
                                            required
                                        />
                                    </div>
                                </div>

                                <div className="hidden">
                                    <label className={labelClass}>Número de cuotas</label>
                                    <input
                                        name="numero_cuotas"
                                        type="number"
                                        min="1"
                                        max="24"
                                        step="1"
                                        value={manualInvoiceData.numero_cuotas}
                                        onChange={handleManualInvoiceChange}
                                        className={flatInputClass}
                                    />
                                    <p className="mt-1 text-[10px] font-semibold text-slate-500">Una cuota por factura mensual. Usa 1 para cobrarlo completo en la próxima.</p>
                                </div>

                                <div className="hidden">
                                    <label className={labelClass}>Descripción opcional</label>
                                    <textarea
                                        name="descripcion"
                                        value={manualInvoiceData.descripcion}
                                        onChange={handleManualInvoiceChange}
                                        rows={3}
                                        className={`${flatInputClass} resize-none`}
                                        placeholder="Detalle del cargo..."
                                    />
                                </div>

                                <label className="flex items-start gap-3 p-4 rounded-2xl bg-amber-50 dark:bg-amber-900/10 border border-amber-200 dark:border-amber-500/20 cursor-pointer">
                                    <input
                                        name="afecta_corte"
                                        type="checkbox"
                                        checked={manualInvoiceData.afecta_corte}
                                        onChange={handleManualInvoiceChange}
                                        className="mt-1"
                                    />
                                    <span>
                                        <span className="block text-xs font-semibold text-amber-700 dark:text-amber-300">Afecta corte del servicio</span>
                                        <span className="block text-[11px] text-amber-700/70 dark:text-amber-200/70 font-bold mt-1">
                                            Por defecto los adicionales no suspenden Internet.
                                        </span>
                                    </span>
                                </label>

                                <div className="flex gap-2 pt-2">
                                    <button type="button" onClick={() => setIsManualInvoiceOpen(false)} className="flex-1 bg-slate-100 dark:bg-slate-800 py-3 rounded-xl font-bold text-sm">
                                        Cancelar
                                    </button>
                                    <button type="submit" className="flex-1 bg-blue-600 hover:bg-blue-500 text-white py-3 rounded-xl font-black text-sm">
                                        Agregar servicio
                                    </button>
                                </div>
                            </form>
                        </Dialog.Panel>
                    </div>
                </Dialog>
            </Transition>

            {/* MODAL SWAP DE ONU SEGURA */}
            <Transition appear show={isSwapOpen} as={Fragment}>
                <Dialog as="div" className="relative z-[100]" onClose={() => setIsSwapOpen(false)}>
                    <div className="fixed inset-0 bg-slate-900/40 dark:bg-black/60 backdrop-blur-sm" />
                    <div className="fixed inset-0 flex items-center justify-center p-4">
                        <Dialog.Panel className="w-full max-w-sm bg-white dark:bg-[#0f1115] rounded-[2rem] p-6 shadow-2xl">
                            <h3 className="font-black text-lg mb-4 text-slate-800 dark:text-white">Cambiar ONU</h3>
                            <form onSubmit={handleProcesarSwap} className="space-y-4">
                                {cliente?.onu_asignada && (
                                    <div>
                                        <label className={labelClass}>Estado del equipo actual</label>
                                        <select value={swapData.estado_vieja_onu} onChange={(e) => setSwapData(p => ({ ...p, estado_vieja_onu: e.target.value }))} className={flatInputClass}>
                                            <option value="CON_FALLA">Con Falla / Retirado</option>
                                            <option value="DISPONIBLE">Funcional (A Inventario)</option>
                                        </select>
                                    </div>
                                )}
                                <div>
                                    <label className={labelClass}>Nuevo Equipo</label>
                                    {equiposCompatibles.length === 0 ? (
                                        <div className="p-3 bg-rose-50 text-rose-600 rounded-xl text-xs font-bold">Sin equipos compatibles.</div>
                                    ) : (
                                        <select required value={swapData.nuevo_inventario_id} onChange={(e) => setSwapData(p => ({ ...p, nuevo_inventario_id: e.target.value }))} className={flatInputClass}>
                                            <option value="">Elegir del inventario...</option>
                                            {equiposCompatibles.map(e => <option key={e.id} value={e.id}>{e.identificador}</option>)}
                                        </select>
                                    )}
                                </div>
                                <div className="flex gap-2 mt-6">
                                    <button type="button" onClick={() => setIsSwapOpen(false)} className="flex-1 bg-slate-100 dark:bg-slate-800 py-3 rounded-xl font-bold text-sm">Cancelar</button>
                                    <button type="submit" disabled={!swapData.nuevo_inventario_id} className="flex-1 bg-blue-600 text-white py-3 rounded-xl font-bold text-sm disabled:opacity-50">Aplicar</button>
                                </div>
                            </form>
                        </Dialog.Panel>
                    </div>
                </Dialog>
            </Transition>
        </Transition>
    );
}

// ================= SUBCOMPONENTES VISUALES =================


/** Un dato de la ficha: etiqueta a la izquierda y valor a la derecha, como lista. */
const DetailTile = ({ label, value, highlight, danger, copy, onClick }: DetailTileProps) => (
    <div className="flex min-h-12 items-center justify-between gap-3 border-b border-[#ececf0] py-2.5 last:border-b-0 dark:border-slate-800 sm:[&:nth-last-child(2):nth-child(odd)]:border-b-0">
        <span className="shrink-0 text-[15px] text-slate-900 dark:text-white">{label}</span>
        <span className="flex min-w-0 items-center gap-1">
            {onClick ? (
                <button
                    type="button"
                    onClick={onClick}
                    className="min-w-0 break-words text-right text-[15px] font-semibold text-blue-600 hover:text-blue-500 dark:text-blue-400"
                >
                    {value || 'N/A'}
                </button>
            ) : (
                <span className={classNames(
                    'min-w-0 break-words text-right text-[15px]',
                    danger ? 'font-semibold text-red-600 dark:text-red-400' : highlight ? 'font-semibold text-slate-900 dark:text-white' : 'text-[#5b6170] dark:text-slate-300',
                )}>{value || 'N/A'}</span>
            )}
            {copy && value && value !== 'N/A' && value !== 'DHCP' && value !== 'Sin equipo' && (
                <button
                    type="button"
                    onClick={(event) => { event.stopPropagation(); navigator.clipboard.writeText(String(value)); toast.success("Copiado"); }}
                    className="shrink-0 rounded-md p-1.5 text-slate-300 transition hover:text-blue-500 active:bg-slate-100 dark:text-slate-600 dark:active:bg-slate-800"
                    title={`Copiar ${label}`}
                >
                    <ClipboardDocumentIcon className="h-4 w-4" />
                </button>
            )}
        </span>
    </div>
);

const StatusPill = ({ label, value, className }: StatusPillProps) => (
    <span className={classNames("inline-flex items-center gap-1 rounded-full px-2.5 py-1 text-xs font-semibold", className)}>
        <span className="opacity-70">{label}:</span> {value || 'N/A'}
    </span>
);

/** Grupo de la ficha, como lista del iPhone: título gris afuera y tarjeta blanca. */
const SectionCard = ({ title, children }: SectionCardProps) => (
    <section>
        <h3 className="px-1 pb-1.5 text-[13px] font-semibold uppercase text-[#5b6170] dark:text-slate-400">{title}</h3>
        <div className="rounded-2xl bg-white px-4 py-1 ring-1 ring-black/[0.04] dark:bg-slate-900 dark:ring-white/[0.06]">
            {children}
        </div>
    </section>
);

const InfoRow = ({ label, value, copy }: InfoRowProps) => (
    <div className="py-3 flex justify-between items-center group">
        <span className="text-xs font-medium text-slate-500">{label}</span>
        <div className="flex items-center gap-2">
            <span className="text-sm font-semibold text-slate-800 dark:text-slate-200 text-right">{value}</span>
            {copy && value && value !== 'N/A' && (
                <button onClick={() => { navigator.clipboard.writeText(value); toast.success("Copiado"); }} className="p-1.5 text-slate-300 hover:text-blue-500 rounded-md active:bg-slate-100 dark:active:bg-slate-800">
                    <ClipboardDocumentIcon className="w-4 h-4" />
                </button>
            )}
        </div>
    </div>
);
