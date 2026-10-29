import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useFocusEffect } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import type { NativeStackScreenProps } from '@react-navigation/native-stack';
import type { Palette } from '../theme/colors';
import { useTheme, useThemedStyles } from '../theme/theme';
import { FONT_FAMILY, ROW_PRESS_OPACITY } from '../theme/tokens';
import { formatDate, formatPrice } from '../utils/format';
import { paymentMethodLabel } from '../utils/payment';
import {
  cancelAdminSale,
  fetchAdminSaleDetail,
  fetchAdminTrashDetail,
} from '../api/admin/sales';
import { downloadAndShareAdminBoleta, fetchAdminReceiptPayload } from '../api/admin/boleta';
import { emitAdminSaleInvoice, voidAdminSaleInvoice } from '../api/invoice';
import { ApiError } from '../api/client';
import type { EmitInvoicePayload } from '../api/invoice';
import { usePrinter } from '../context/PrinterContext';
import { useAuth } from '../context/AuthContext';
import PrinterSheet from '../components/PrinterSheet';
import DashedLine from '../components/DashedLine';
import InvoiceSection from '../components/InvoiceSection';
import EmitInvoiceSheet from '../components/EmitInvoiceSheet';
import VoidInvoiceSheet from '../components/VoidInvoiceSheet';
import type { AdminSaleDetail, SaleInvoice } from '../types';
import type { AdminSalesStackParamList } from '../navigation/types';

type Props = NativeStackScreenProps<AdminSalesStackParamList, 'AdminSaleDetail'>;

export default function AdminSaleDetailScreen({ route, navigation }: Props) {
  const { sale, trashed = false } = route.params;
  const insets = useSafeAreaInsets();
  const styles = useThemedStyles(makeStyles);
  const colors = useTheme();
  const [detail, setDetail] = useState<AdminSaleDetail | null>(null);
  const [loadingItems, setLoadingItems] = useState(true);
  const [downloading, setDownloading] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [printerOpen, setPrinterOpen] = useState(false);
  const printer = usePrinter();
  const { tenant } = useAuth();
  const [emitOpen, setEmitOpen] = useState(false);
  const [emitting, setEmitting] = useState(false);
  const [localInvoice, setLocalInvoice] = useState<SaleInvoice | null>(null);
  const [voidOpen, setVoidOpen] = useState(false);
  const [voiding, setVoiding] = useState(false);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      setLoadingItems(true);
      const fetcher = trashed ? fetchAdminTrashDetail : fetchAdminSaleDetail;
      fetcher(sale.id)
        .then((d) => active && setDetail(d))
        .catch(() => active && setDetail(null))
        .finally(() => active && setLoadingItems(false));
      return () => {
        active = false;
      };
    }, [sale.id, trashed])
  );

  // Reset per-sale state when a REUSED screen instance is pointed at a different
  // sale (navigation updates params without remounting). Without this the previous
  // sale's emitted invoice leaks and the new sale looks already-emitted.
  useEffect(() => {
    setDetail(null);
    setLocalInvoice(null);
  }, [sale.id]);

  // Prefer the freshly-fetched detail; fall back to the row passed via params.
  const v = detail ?? sale;
  const items = detail?.items ?? null;
  // A cancelled sale (either opened from trash, or the passed row carries a
  // deletedAt) can't be cancelled again.
  const isCancelled = trashed || !!detail?.deletedAt || !!sale.deletedAt;
  const deletedAt = detail?.deletedAt ?? sale.deletedAt ?? null;

  // SUNAT invoicing: plan-gated, and never on a cancelled sale.
  const invoice = localInvoice ?? v.invoice;
  const canEmit = tenant?.features?.facturacion === true && !isCancelled;

  async function emitInvoice(payload: EmitInvoicePayload) {
    if (emitting) return;
    setEmitting(true);
    try {
      const inv = await emitAdminSaleInvoice(sale.id, payload);
      setLocalInvoice(inv);
      setEmitOpen(false);
      if (inv.status !== 'accepted') {
        Alert.alert('Comprobante no aceptado', inv.errorMessage ?? 'SUNAT no aceptó el comprobante.');
      } else {
        // The emit response omits `can_be_voided`; refetch so the "Anular
        // comprobante" affordance reflects the server's verdict (facturas only).
        fetchAdminSaleDetail(sale.id)
          .then((d) => {
            setDetail(d);
            setLocalInvoice(null);
          })
          .catch(() => {});
      }
    } catch (e) {
      if (e instanceof ApiError) {
        if (e.status === 401) return;
        if (e.status === 409) {
          setEmitOpen(false);
          fetchAdminSaleDetail(sale.id).then(setDetail).catch(() => {});
          Alert.alert('Ya emitido', 'Esta venta ya tiene un comprobante.');
        } else if (e.status === 422) {
          Alert.alert('Datos inválidos', e.message);
        } else {
          setEmitOpen(false);
          Alert.alert('No se pudo emitir', e.message);
        }
      } else {
        Alert.alert('Error', 'Ocurrió un error. Inténtalo de nuevo.');
      }
    } finally {
      setEmitting(false);
    }
  }

  async function voidInvoice(reason: string) {
    if (voiding) return;
    setVoiding(true);
    try {
      const { invoice: inv, message } = await voidAdminSaleInvoice(sale.id, reason);
      setVoidOpen(false);
      setLocalInvoice(inv);
      if (inv.voidedAt) {
        // Facturas confirm synchronously; boletas are registered now and sent to
        // SUNAT in the next daily summary (voidPendingSunat).
        Alert.alert(
          inv.voidPendingSunat ? 'Anulación registrada' : 'Comprobante anulado',
          inv.voidPendingSunat
            ? 'La baja se enviará a SUNAT en el próximo resumen diario.'
            : message
        );
        // Refetch so canBeVoided flips to false and the badge reflects the baja.
        fetchAdminSaleDetail(sale.id)
          .then((d) => {
            setDetail(d);
            setLocalInvoice(null);
          })
          .catch(() => {});
      } else if (inv.voidStatus === 'rejected') {
        Alert.alert('SUNAT rechazó la anulación', inv.voidErrorMessage ?? 'Revisa el plazo (hasta 7 días) y los datos.');
      } else {
        // failed → network/5xx, reintentable.
        Alert.alert('No se pudo anular', inv.voidErrorMessage ?? 'Hubo un problema con SUNAT. Inténtalo de nuevo.');
      }
    } catch (e) {
      if (e instanceof ApiError) {
        if (e.status === 401) return;
        if (e.status === 409) {
          setVoidOpen(false);
          fetchAdminSaleDetail(sale.id).then(setDetail).catch(() => {});
          Alert.alert('Anulación en proceso', 'Este comprobante ya fue anulado o la baja está en curso.');
        } else if (e.status === 404) {
          Alert.alert('Sin comprobante', 'Esta venta no tiene un comprobante para anular.');
        } else {
          // 422 (no anulable — p. ej. boleta — o motivo inválido), 503 (sin token).
          Alert.alert('No se pudo anular', e.message);
        }
      } else {
        Alert.alert('Error', 'Ocurrió un error. Inténtalo de nuevo.');
      }
    } finally {
      setVoiding(false);
    }
  }

  async function handleDownload() {
    if (downloading) return;
    setDownloading(true);
    try {
      await downloadAndShareAdminBoleta(sale.id);
    } catch {
      Alert.alert('No se pudo descargar', 'No se pudo obtener la boleta. Inténtalo de nuevo.');
    } finally {
      setDownloading(false);
    }
  }

  function confirmCancel() {
    Alert.alert(
      'Anular venta',
      `¿Anular la venta #${sale.id}? Se devolverá el stock a la sucursal original. Esta acción no se puede deshacer.`,
      [
        { text: 'Volver', style: 'cancel' },
        { text: 'Anular', style: 'destructive', onPress: doCancel },
      ]
    );
  }

  async function doCancel() {
    if (cancelling) return;
    setCancelling(true);
    try {
      const res = await cancelAdminSale(sale.id);
      const warning =
        res.skipped > 0
          ? `\n\n${res.skipped} artículo(s) no se pudieron restaurar (producto eliminado del catálogo).`
          : '';
      // Back to whichever list opened this — Ventas or Inicio. Both re-fetch on
      // focus, so the anulled sale is gone by the time it is on screen again.
      Alert.alert('Venta anulada', `${res.message}${warning}`, [
        { text: 'Aceptar', onPress: () => navigation.goBack() },
      ]);
    } catch (e: any) {
      Alert.alert('No se pudo anular', e?.message ?? 'Inténtalo de nuevo.');
    } finally {
      setCancelling(false);
    }
  }

  const busy = downloading || cancelling || printing || voiding;

  // Label the PDF button + hint by the comprobante's fiscal state (optional UX
  // from the backend's 2026-10-26 receipt change — the endpoint is unchanged).
  const hasAcceptedInvoice = invoice?.status === 'accepted';
  const isFactura = invoice?.tipoDoc === '01';
  const pdfLabel = hasAcceptedInvoice
    ? isFactura
      ? 'Descargar factura (PDF)'
      : 'Descargar boleta (PDF)'
    : 'Descargar ticket (PDF)';
  const receiptHint = hasAcceptedInvoice
    ? invoice?.voidedAt
      ? 'El comprobante SUNAT fue anulado (comunicación de baja).'
      : `Comprobante SUNAT válido: ${invoice?.displayNumber}.`
    : 'La boleta es el recibo interno (no es comprobante SUNAT).';

  async function handlePrint() {
    if (printing) return;
    setPrinting(true);
    try {
      const { payload, encoding } = await fetchAdminReceiptPayload(sale.id);
      await printer.printPayload(payload, encoding);
    } catch (e: any) {
      Alert.alert(
        'No se pudo imprimir',
        e?.message ?? 'Revisa que la impresora esté encendida y en rango.'
      );
    } finally {
      setPrinting(false);
    }
  }

  return (
    <View style={styles.container}>
      {/* Header (5a): navy panel (admin chrome) + white-card back + "Venta #N". */}
      <View style={[styles.header, { paddingTop: insets.top + 16 }]}>
        <View style={styles.headerCircle} pointerEvents="none" />
        <View style={styles.headerRow}>
          <TouchableOpacity
            style={styles.backBtn}
            onPress={() => navigation.goBack()}
            activeOpacity={ROW_PRESS_OPACITY}
            accessibilityRole="button"
            accessibilityLabel="Volver"
          >
            <Ionicons name="chevron-back" size={22} color={colors.onChrome} />
          </TouchableOpacity>
          <Text style={styles.headerTitle} numberOfLines={1}>
            Venta #{sale.id}
          </Text>
        </View>
      </View>

      <ScrollView
        contentContainerStyle={styles.scroll}
        showsVerticalScrollIndicator={false}
      >
        {/* Cancelled banner */}
        {isCancelled && (
          <View style={styles.banner}>
            <View style={styles.bannerIcon}>
              <Ionicons name="close-circle-outline" size={19} color={colors.error} />
            </View>
            <View style={styles.bannerText}>
              <Text style={styles.bannerTitle}>Venta anulada</Text>
              <Text style={styles.bannerLine}>
                {deletedAt ? formatDate(deletedAt) : 'Fecha no disponible'}
                {v.branch ? ` · stock devuelto a ${v.branch.name}` : ''}
              </Text>
            </View>
          </View>
        )}

        {/* Sale data */}
        <View style={[styles.card, isCancelled && styles.cardMuted]}>
          <View style={styles.dataRow}>
            <View style={styles.dataIcon}>
              <Ionicons name="person-outline" size={17} color="rgba(22, 33, 58, 0.55)" />
            </View>
            <View style={styles.dataText}>
              <Text style={styles.dataLabel}>Cliente</Text>
              <Text style={styles.dataValueLg}>{v.customerName}</Text>
            </View>
          </View>

          <View style={styles.divider} />

          <View style={styles.dataCols}>
            <View style={styles.dataCol}>
              <Text style={styles.dataLabel}>Fecha y hora</Text>
              <Text style={styles.dataValue}>{formatDate(v.createdAt)}</Text>
            </View>
            <View>
              <Text style={styles.dataLabel}>Pago</Text>
              <View style={styles.payChip}>
                <Text style={styles.payChipText}>{paymentMethodLabel(v.paymentMethod)}</Text>
              </View>
            </View>
          </View>

          {(!!v.seller || !!v.branch) && (
            <>
              <View style={styles.divider} />
              <View style={styles.dataCols}>
                <View style={styles.dataCol}>
                  <Text style={styles.dataLabel}>Vendedor</Text>
                  <Text style={styles.dataValue}>{v.seller?.name ?? '—'}</Text>
                </View>
                <View style={styles.dataCol}>
                  <Text style={styles.dataLabel}>Sucursal</Text>
                  <Text style={styles.dataValue}>{v.branch?.name ?? '—'}</Text>
                </View>
              </View>
            </>
          )}

          {!!v.notes && (
            <View style={styles.notesBlock}>
              <Text style={styles.dataLabel}>Notas</Text>
              <Text style={styles.notesText}>{v.notes}</Text>
            </View>
          )}
        </View>

        {/* Products */}
        <View style={[styles.card, isCancelled && styles.cardMuted]}>
          <View style={styles.sectionHeader}>
            <View style={styles.dot} />
            <Text style={styles.sectionTitle}>
              Productos{items ? ` (${items.length})` : ''}
            </Text>
          </View>
          {loadingItems && !items ? (
            <ActivityIndicator color={colors.primary} style={styles.loader} />
          ) : items && items.length > 0 ? (
            items.map((item, idx) => (
              <View key={item.id}>
                {idx > 0 && <DashedLine style={styles.itemDash} />}
                <View style={styles.itemRow}>
                  <View style={styles.qtyChip}>
                    <Text style={styles.qtyChipText}>{item.quantity}×</Text>
                  </View>
                  <View style={styles.itemInfo}>
                    <Text style={styles.itemName} numberOfLines={2}>
                      {item.productName}
                    </Text>
                    <Text style={styles.itemDetail} numberOfLines={1}>
                      {item.productCode} · {formatPrice(item.unitPrice)} c/u
                    </Text>
                  </View>
                  <Text style={styles.itemTotal}>{formatPrice(item.subtotal)}</Text>
                </View>
              </View>
            ))
          ) : (
            <Text style={styles.muted}>
              No se pudo cargar el detalle. Puedes descargar la boleta.
            </Text>
          )}
        </View>

        {/* Totals */}
        <View style={[styles.card, isCancelled && styles.cardMuted]}>
          <View style={styles.totalRow}>
            <Text style={styles.subtotalLabel}>Subtotal</Text>
            <Text style={styles.subtotalValue}>{formatPrice(v.subtotal)}</Text>
          </View>
          {v.discount > 0 && (
            <View style={styles.totalRow}>
              <Text style={styles.discountLabel}>Descuento</Text>
              <Text style={styles.discountValue}>− {formatPrice(v.discount)}</Text>
            </View>
          )}
          <DashedLine style={styles.totalDash} />
          <View style={styles.totalRow}>
            <Text style={styles.grandLabel}>TOTAL</Text>
            <Text style={[styles.grandValue, isCancelled && styles.grandValueVoid]}>
              {formatPrice(v.total)}
            </Text>
          </View>
        </View>

        {/* SUNAT electronic receipt */}
        <InvoiceSection
          invoice={invoice}
          canEmit={canEmit}
          onEmit={() => setEmitOpen(true)}
          emitting={emitting}
        />

        {/* Actions */}
        <View style={styles.actions}>
          <TouchableOpacity
            style={[styles.pdfBtn, downloading && styles.pdfBtnBusy]}
            onPress={handleDownload}
            disabled={busy}
            activeOpacity={ROW_PRESS_OPACITY}
            accessibilityRole="button"
          >
            <Ionicons name="download-outline" size={18} color={colors.onChrome} />
            <Text style={styles.pdfText}>
              {downloading ? 'Generando PDF…' : pdfLabel}
            </Text>
          </TouchableOpacity>

          {/* Unlike the seller — who connects from the Ventas header — the admin
              has no other way in, so the button stays visible and opens the
              picker when there's nothing connected yet. */}
          {printer.supported && (
            <TouchableOpacity
              style={styles.printBtn}
              onPress={printer.connected ? handlePrint : () => setPrinterOpen(true)}
              disabled={busy}
              activeOpacity={ROW_PRESS_OPACITY}
              accessibilityRole="button"
            >
              <Ionicons
                name={printer.connected ? 'print-outline' : 'bluetooth-outline'}
                size={18}
                color={colors.primary}
              />
              <Text style={styles.printText}>
                {printing ? 'Imprimiendo…' : printer.connected ? 'Imprimir boleta' : 'Conectar impresora'}
              </Text>
            </TouchableOpacity>
          )}

          {/* Void the SUNAT comprobante — only when the server says it's voidable
              (accepted factura, not yet voided, within the 7-day window). */}
          {invoice?.canBeVoided && (
            <TouchableOpacity
              style={styles.voidBtn}
              onPress={() => setVoidOpen(true)}
              disabled={busy}
              activeOpacity={ROW_PRESS_OPACITY}
              accessibilityRole="button"
            >
              <Ionicons name="remove-circle-outline" size={18} color={colors.error} />
              <Text style={styles.voidText}>{voiding ? 'Anulando…' : 'Anular comprobante SUNAT'}</Text>
            </TouchableOpacity>
          )}

          {/* Cancel — only for active sales */}
          {!isCancelled && (
            <TouchableOpacity
              style={styles.voidBtn}
              onPress={confirmCancel}
              disabled={busy}
              activeOpacity={ROW_PRESS_OPACITY}
              accessibilityRole="button"
            >
              <Ionicons name="close-circle-outline" size={18} color={colors.error} />
              <Text style={styles.voidText}>{cancelling ? 'Anulando…' : 'Anular venta'}</Text>
            </TouchableOpacity>
          )}
        </View>

        <Text style={styles.hint}>
          {isCancelled ? 'Solo lectura. ' : ''}{receiptHint}
        </Text>
      </ScrollView>

      <PrinterSheet visible={printerOpen} onClose={() => setPrinterOpen(false)} />

      <EmitInvoiceSheet
        visible={emitOpen}
        onClose={() => setEmitOpen(false)}
        onSubmit={emitInvoice}
        submitting={emitting}
        initialName={v.customerName}
      />

      <VoidInvoiceSheet
        visible={voidOpen}
        onClose={() => setVoidOpen(false)}
        onSubmit={voidInvoice}
        submitting={voiding}
        displayNumber={invoice?.displayNumber}
      />
    </View>
  );
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },

    // ---- Header ----
    header: {
      paddingHorizontal: 18,
      paddingBottom: 16,
      backgroundColor: colors.chromeFill,
      overflow: 'hidden',
    },
    headerCircle: {
      position: 'absolute',
      width: 250,
      height: 250,
      borderRadius: 999,
      backgroundColor: colors.headerCircle,
      top: -152,
      right: -98,
    },
    headerRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    backBtn: {
      width: 42,
      height: 42,
      borderRadius: 14,
      backgroundColor: colors.chromeButtonBg,
      borderWidth: 2,
      borderColor: colors.chromeButtonBorder,
      alignItems: 'center',
      justifyContent: 'center',
    },
    headerTitle: { flex: 1, fontSize: 26, letterSpacing: -0.8, fontFamily: FONT_FAMILY.black, color: colors.onChrome },

    // ---- Content ----
    scroll: { padding: 18, gap: 12, paddingBottom: 28 },
    card: {
      backgroundColor: colors.surface,
      borderRadius: 20,
      padding: 16,
      shadowColor: '#16213a',
      shadowOpacity: 0.07,
      shadowRadius: 3,
      shadowOffset: { width: 0, height: 1 },
      elevation: 1,
    },
    cardMuted: { opacity: 0.92 },

    // ---- Cancelled banner ----
    banner: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 11,
      backgroundColor: colors.errorSoft,
      borderWidth: 1.5,
      borderColor: '#F3CFC6',
      borderRadius: 18,
      padding: 14,
    },
    bannerIcon: {
      width: 36,
      height: 36,
      borderRadius: 13,
      backgroundColor: colors.surface,
      alignItems: 'center',
      justifyContent: 'center',
    },
    bannerText: { flex: 1 },
    bannerTitle: { fontSize: 15, fontFamily: FONT_FAMILY.black, color: colors.error },
    bannerLine: { fontSize: 12.5, fontFamily: FONT_FAMILY.extrabold, color: 'rgba(194, 47, 12, 0.75)', marginTop: 2 },

    // ---- Sale data ----
    dataRow: { flexDirection: 'row', alignItems: 'center', gap: 10 },
    dataIcon: {
      width: 34,
      height: 34,
      borderRadius: 12,
      backgroundColor: colors.fill,
      alignItems: 'center',
      justifyContent: 'center',
    },
    dataText: { flex: 1 },
    dataLabel: {
      fontSize: 11,
      fontFamily: FONT_FAMILY.black,
      letterSpacing: 0.6,
      textTransform: 'uppercase',
      color: 'rgba(22, 33, 58, 0.45)',
    },
    dataValueLg: { fontSize: 15, fontFamily: FONT_FAMILY.black, color: colors.primary, marginTop: 1 },
    dataValue: { fontSize: 14, fontFamily: FONT_FAMILY.extrabold, color: colors.primary, marginTop: 2 },
    divider: { height: 1, backgroundColor: '#EEF0F4', marginVertical: 12 },
    dataCols: { flexDirection: 'row', gap: 12 },
    dataCol: { flex: 1 },
    payChip: {
      alignSelf: 'flex-start',
      paddingHorizontal: 9,
      paddingVertical: 4,
      borderRadius: 9,
      backgroundColor: '#FFF3CF',
      marginTop: 2,
    },
    payChipText: { fontSize: 12, fontFamily: FONT_FAMILY.black, color: '#8A6400' },
    notesBlock: { backgroundColor: '#F7F8FA', borderRadius: 14, padding: 12, marginTop: 12 },
    notesText: { fontSize: 13.5, fontFamily: FONT_FAMILY.bold, color: 'rgba(22, 33, 58, 0.7)', lineHeight: 19, marginTop: 3 },

    // ---- Products ----
    sectionHeader: { flexDirection: 'row', alignItems: 'center', gap: 9, paddingBottom: 3 },
    dot: { width: 8, height: 8, borderRadius: 999, backgroundColor: colors.chromeFill },
    sectionTitle: { fontSize: 15.5, fontFamily: FONT_FAMILY.black, color: colors.primary },
    loader: { marginVertical: 16 },
    muted: { fontSize: 13.5, fontFamily: FONT_FAMILY.bold, color: colors.textSecondary, marginTop: 8, lineHeight: 19 },
    itemDash: { marginVertical: 0 },
    itemRow: { flexDirection: 'row', alignItems: 'flex-start', gap: 11, paddingVertical: 11 },
    qtyChip: {
      minWidth: 34,
      height: 26,
      paddingHorizontal: 7,
      borderRadius: 9,
      backgroundColor: colors.fill,
      alignItems: 'center',
      justifyContent: 'center',
    },
    qtyChipText: { fontSize: 12.5, fontFamily: FONT_FAMILY.black, color: colors.primary },
    itemInfo: { flex: 1, minWidth: 0 },
    itemName: { fontSize: 14.5, fontFamily: FONT_FAMILY.extrabold, color: colors.primary, lineHeight: 18 },
    itemDetail: { fontSize: 11.5, fontFamily: FONT_FAMILY.bold, color: 'rgba(22, 33, 58, 0.5)', marginTop: 2 },
    itemTotal: { fontSize: 14.5, fontFamily: FONT_FAMILY.black, color: colors.primary },

    // ---- Totals ----
    totalRow: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 4 },
    subtotalLabel: { fontSize: 13.5, fontFamily: FONT_FAMILY.bold, color: 'rgba(22, 33, 58, 0.6)' },
    subtotalValue: { fontSize: 14.5, fontFamily: FONT_FAMILY.extrabold, color: colors.primary },
    discountLabel: { fontSize: 13.5, fontFamily: FONT_FAMILY.black, color: colors.error },
    discountValue: { fontSize: 14.5, fontFamily: FONT_FAMILY.black, color: colors.error },
    totalDash: { marginTop: 8, marginBottom: 10 },
    grandLabel: {
      fontSize: 12.5,
      fontFamily: FONT_FAMILY.black,
      letterSpacing: 1,
      textTransform: 'uppercase',
      color: 'rgba(22, 33, 58, 0.5)',
    },
    grandValue: { fontSize: 28, fontFamily: FONT_FAMILY.black, color: colors.primary, letterSpacing: -1 },
    grandValueVoid: { color: 'rgba(22, 33, 58, 0.55)', textDecorationLine: 'line-through' },

    // ---- Actions ----
    actions: { gap: 10, marginTop: 4 },
    pdfBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 9,
      height: 54,
      borderRadius: 17,
      backgroundColor: colors.chromeFill,
      shadowColor: '#16213a',
      shadowOpacity: 0.26,
      shadowRadius: 20,
      shadowOffset: { width: 0, height: 8 },
      elevation: 4,
    },
    pdfBtnBusy: { backgroundColor: '#5A6377', shadowOpacity: 0, elevation: 0 },
    pdfText: { fontSize: 15.5, fontFamily: FONT_FAMILY.black, color: colors.onChrome },
    printBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 9,
      height: 54,
      borderRadius: 17,
      backgroundColor: colors.surface,
      borderWidth: 1.5,
      borderColor: colors.controlBorder,
    },
    printText: { fontSize: 15.5, fontFamily: FONT_FAMILY.black, color: colors.primary },
    voidBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 9,
      height: 54,
      borderRadius: 17,
      backgroundColor: colors.errorSoft,
      borderWidth: 1.5,
      borderColor: '#F3CFC6',
    },
    voidText: { fontSize: 15.5, fontFamily: FONT_FAMILY.black, color: colors.error },
    hint: {
      fontSize: 11.5,
      fontFamily: FONT_FAMILY.bold,
      color: 'rgba(22, 33, 58, 0.45)',
      textAlign: 'center',
      lineHeight: 17,
      marginTop: 8,
      paddingHorizontal: 10,
    },
  });
