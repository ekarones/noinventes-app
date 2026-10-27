import { useEffect, useState } from 'react';
import { StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import type { Palette } from '../theme/colors';
import { useTheme, useThemedStyles } from '../theme/theme';
import { FONT_FAMILY, ROW_PRESS_OPACITY } from '../theme/tokens';
import BottomSheet from './BottomSheet';

type Props = {
  visible: boolean;
  onClose: () => void;
  // The screen performs the API call and closes the sheet on success.
  onSubmit: (reason: string) => void;
  submitting: boolean;
  // The comprobante being voided, for context in the sheet copy.
  displayNumber?: string;
};

// SUNAT caps the void reason (desMotivoBaja) at 250 chars; it needs at least a few.
const MIN = 3;
const MAX = 250;

export default function VoidInvoiceSheet({ visible, onClose, onSubmit, submitting, displayNumber }: Props) {
  const colors = useTheme();
  const styles = useThemedStyles(makeStyles);

  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);

  // Reset each time the sheet opens.
  useEffect(() => {
    if (visible) {
      setReason('');
      setError(null);
    }
  }, [visible]);

  function submit() {
    if (submitting) return;
    const r = reason.trim();
    if (r.length < MIN) {
      setError('Escribe el motivo de la anulación (mínimo 3 caracteres).');
      return;
    }
    setError(null);
    onSubmit(r);
  }

  const footer = (
    <TouchableOpacity
      style={[styles.cta, submitting && styles.ctaOff]}
      onPress={submit}
      disabled={submitting}
      activeOpacity={ROW_PRESS_OPACITY}
      accessibilityRole="button"
    >
      <Text style={styles.ctaText}>{submitting ? 'Anulando…' : 'Anular comprobante'}</Text>
    </TouchableOpacity>
  );

  return (
    <BottomSheet visible={visible} onClose={onClose} title="Anular comprobante SUNAT" keyboardAware footer={footer}>
      <View style={styles.body}>
        <Text style={styles.intro}>
          Se enviará una comunicación de baja a SUNAT{displayNumber ? ` para ${displayNumber}` : ''}. Esta
          acción no se puede deshacer.
        </Text>

        <Text style={styles.label}>Motivo de la anulación</Text>
        <TextInput
          style={styles.input}
          value={reason}
          onChangeText={(t) => {
            setReason(t);
            setError(null);
          }}
          placeholder="Ej: Error en los datos del cliente"
          placeholderTextColor={colors.textSecondary}
          maxLength={MAX}
          multiline
        />
        <Text style={styles.counter}>
          {reason.trim().length}/{MAX}
        </Text>

        {!!error && <Text style={styles.error}>{error}</Text>}
      </View>
    </BottomSheet>
  );
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    body: { gap: 8 },
    intro: { fontSize: 13, fontFamily: FONT_FAMILY.bold, color: colors.textSecondary, lineHeight: 18 },
    label: {
      fontSize: 11.5,
      fontFamily: FONT_FAMILY.black,
      letterSpacing: 0.6,
      textTransform: 'uppercase',
      color: colors.textSecondary,
      marginTop: 6,
    },
    input: {
      minHeight: 72,
      paddingHorizontal: 14,
      paddingTop: 12,
      paddingBottom: 12,
      borderWidth: 1.5,
      borderColor: colors.controlBorder,
      borderRadius: 15,
      fontSize: 15,
      fontFamily: FONT_FAMILY.extrabold,
      color: colors.primary,
      textAlignVertical: 'top',
    },
    counter: { fontSize: 11, fontFamily: FONT_FAMILY.bold, color: colors.textSecondary, textAlign: 'right' },
    error: { fontSize: 12, fontFamily: FONT_FAMILY.bold, color: colors.error, marginTop: 6 },
    cta: {
      height: 54,
      borderRadius: 16,
      backgroundColor: colors.error,
      alignItems: 'center',
      justifyContent: 'center',
    },
    ctaOff: { backgroundColor: colors.fill },
    ctaText: { fontSize: 16, fontFamily: FONT_FAMILY.black, color: '#fff' },
  });
