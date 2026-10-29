import { ActivityIndicator, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { Palette } from '../theme/colors';
import { useTheme, useThemedStyles } from '../theme/theme';
import { FONT_FAMILY, ROW_PRESS_OPACITY } from '../theme/tokens';
import type { SaleInvoice } from '../types';

type Props = {
  invoice: SaleInvoice | null;
  // Whether the tenant's plan includes SUNAT invoicing (features.facturacion).
  canEmit: boolean;
  // Open the emit form (also used to retry a failed / rejected one).
  onEmit: () => void;
  emitting: boolean;
};

// The SUNAT receipt block in a sale detail: shows the issued number, or the error,
// or a button to emit. Hidden entirely when the plan lacks invoicing and none was
// ever emitted.
export default function InvoiceSection({ invoice, canEmit, onEmit, emitting }: Props) {
  const colors = useTheme();
  const styles = useThemedStyles(makeStyles);

  // No receipt and the plan can't emit → nothing to show.
  if (!invoice && !canEmit) return null;

  if (!invoice) {
    return (
      <TouchableOpacity
        style={styles.emitBtn}
        onPress={onEmit}
        disabled={emitting}
        activeOpacity={ROW_PRESS_OPACITY}
        accessibilityRole="button"
      >
        <Ionicons name="document-text-outline" size={18} color={colors.primary} />
        <Text style={styles.emitText}>{emitting ? 'Emitiendo…' : 'Emitir comprobante SUNAT'}</Text>
      </TouchableOpacity>
    );
  }

  if (invoice.status === 'pending' || emitting) {
    return (
      <View style={[styles.card, { backgroundColor: colors.fill }]}>
        <ActivityIndicator size="small" color={colors.primary} />
        <Text style={styles.cardText}>Procesando comprobante…</Text>
      </View>
    );
  }

  // A voided comprobante. `status` stays `accepted`, so this must be checked
  // first — the source of truth is `voidedAt`. A boleta void is async: while
  // `voidPendingSunat` it's registered locally but not yet confirmed by SUNAT
  // (goes out in the next daily summary), shown amber instead of red.
  if (invoice.voidedAt) {
    const pending = invoice.voidPendingSunat;
    const fg = pending ? colors.warning : colors.error;
    return (
      <View
        style={[
          styles.card,
          styles.cardColumn,
          { backgroundColor: pending ? colors.warningSoft : colors.errorSoft },
        ]}
      >
        <View style={styles.rowTop}>
          <Ionicons name={pending ? 'time' : 'close-circle'} size={20} color={fg} />
          <View style={styles.texts}>
            <Text style={[styles.title, { color: fg }]}>
              {pending ? 'Anulada (pendiente SUNAT)' : 'Comprobante anulado'}
            </Text>
            <Text style={styles.number}>{invoice.displayNumber}</Text>
          </View>
        </View>
        {pending && (
          <Text style={styles.errorMsg}>
            La baja se enviará a SUNAT en el próximo resumen diario.
          </Text>
        )}
        {!!invoice.voidReason && <Text style={styles.errorMsg}>Motivo: {invoice.voidReason}</Text>}
      </View>
    );
  }

  if (invoice.status === 'accepted') {
    return (
      <View style={[styles.card, { backgroundColor: colors.successSoft }]}>
        <Ionicons name="checkmark-circle" size={20} color={colors.success} />
        <View style={styles.texts}>
          <Text style={[styles.title, { color: colors.success }]}>Comprobante emitido</Text>
          <Text style={styles.number}>{invoice.displayNumber}</Text>
        </View>
      </View>
    );
  }

  // failed (retryable) or rejected (emit a new one). Both offer the emit action.
  const isFailed = invoice.status === 'failed';
  const bg = isFailed ? colors.warningSoft : colors.errorSoft;
  const fg = isFailed ? colors.warning : colors.error;
  return (
    <View style={[styles.card, styles.cardColumn, { backgroundColor: bg }]}>
      <View style={styles.rowTop}>
        <Ionicons name="alert-circle" size={20} color={fg} />
        <View style={styles.texts}>
          <Text style={[styles.title, { color: fg }]}>
            {isFailed ? 'No se pudo emitir' : 'Rechazado por SUNAT'}
          </Text>
          {!!invoice.errorMessage && <Text style={styles.errorMsg}>{invoice.errorMessage}</Text>}
        </View>
      </View>
      <TouchableOpacity
        style={styles.retryBtn}
        onPress={onEmit}
        disabled={emitting}
        activeOpacity={ROW_PRESS_OPACITY}
        accessibilityRole="button"
      >
        <Ionicons name="refresh" size={16} color={colors.primary} />
        <Text style={styles.retryText}>{isFailed ? 'Reintentar' : 'Emitir de nuevo'}</Text>
      </TouchableOpacity>
    </View>
  );
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    emitBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 9,
      height: 52,
      borderRadius: 16,
      borderWidth: 1.5,
      borderColor: colors.controlBorder,
      backgroundColor: colors.surface,
    },
    emitText: { fontSize: 15, fontFamily: FONT_FAMILY.black, color: colors.primary },
    card: { flexDirection: 'row', alignItems: 'center', gap: 11, borderRadius: 16, padding: 14 },
    cardColumn: { flexDirection: 'column', alignItems: 'stretch', gap: 12 },
    rowTop: { flexDirection: 'row', alignItems: 'center', gap: 11 },
    texts: { flex: 1, minWidth: 0 },
    cardText: { fontSize: 13.5, fontFamily: FONT_FAMILY.bold, color: colors.primary },
    title: { fontSize: 14, fontFamily: FONT_FAMILY.black },
    number: { fontSize: 13, fontFamily: FONT_FAMILY.extrabold, color: colors.primary, marginTop: 2 },
    errorMsg: { fontSize: 12, fontFamily: FONT_FAMILY.bold, color: colors.primary, marginTop: 3, lineHeight: 16 },
    retryBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 7,
      height: 42,
      borderRadius: 13,
      backgroundColor: colors.surface,
    },
    retryText: { fontSize: 13.5, fontFamily: FONT_FAMILY.black, color: colors.primary },
  });
