import { useEffect, useState } from 'react';
import { StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import type { Palette } from '../theme/colors';
import { useTheme, useThemedStyles } from '../theme/theme';
import { FONT_FAMILY, ROW_PRESS_OPACITY } from '../theme/tokens';
import BottomSheet from './BottomSheet';
import type { EmitInvoicePayload, InvoiceDocType } from '../api/invoice';

type Props = {
  visible: boolean;
  onClose: () => void;
  // The screen performs the API call and closes the sheet on success.
  onSubmit: (payload: EmitInvoicePayload) => void;
  submitting: boolean;
  // Prefill the name from the sale's customer.
  initialName?: string;
};

const DOC_TYPES: { value: InvoiceDocType; label: string }[] = [
  { value: '1', label: 'DNI' },
  { value: '6', label: 'RUC' },
  { value: '4', label: 'CE' },
  { value: '7', label: 'Pasaporte' },
];

// Client-side mirror of the server's validation, so the user gets feedback before
// the request. RUC emits a factura; the rest a boleta.
function validateDoc(type: InvoiceDocType, num: string): string | null {
  const n = num.trim();
  if (!n) return 'Ingresa el número de documento.';
  if (type === '1' && !/^\d{8}$/.test(n)) return 'El DNI debe tener 8 dígitos.';
  if (type === '6' && !/^(10|15|17|20)\d{9}$/.test(n)) return 'El RUC debe tener 11 dígitos y empezar con 10, 15, 17 o 20.';
  if ((type === '4' || type === '7') && !/^[a-zA-Z0-9]{1,15}$/.test(n)) return 'Documento inválido (hasta 15 caracteres).';
  return null;
}

export default function EmitInvoiceSheet({ visible, onClose, onSubmit, submitting, initialName }: Props) {
  const colors = useTheme();
  const styles = useThemedStyles(makeStyles);

  const [docType, setDocType] = useState<InvoiceDocType>('1');
  const [docNumber, setDocNumber] = useState('');
  const [name, setName] = useState('');
  const [address, setAddress] = useState('');
  const [error, setError] = useState<string | null>(null);

  // Reset the form each time the sheet opens.
  useEffect(() => {
    if (visible) {
      setDocType('1');
      setDocNumber('');
      setName(initialName?.trim() && initialName.trim() !== 'Cliente final' ? initialName.trim() : '');
      setAddress('');
      setError(null);
    }
  }, [visible, initialName]);

  const isRuc = docType === '6';

  function submit() {
    if (submitting) return;
    const docErr = validateDoc(docType, docNumber);
    if (docErr) {
      setError(docErr);
      return;
    }
    if (!name.trim()) {
      setError('Ingresa el nombre o razón social.');
      return;
    }
    setError(null);
    onSubmit({
      customerDocType: docType,
      customerDocNumber: docNumber,
      customerName: name,
      customerAddress: address.trim() || undefined,
    });
  }

  const footer = (
    <TouchableOpacity
      style={[styles.cta, submitting && styles.ctaOff]}
      onPress={submit}
      disabled={submitting}
      activeOpacity={ROW_PRESS_OPACITY}
      accessibilityRole="button"
    >
      <Text style={styles.ctaText}>{submitting ? 'Emitiendo…' : 'Emitir comprobante'}</Text>
    </TouchableOpacity>
  );

  return (
    <BottomSheet visible={visible} onClose={onClose} title="Emitir comprobante SUNAT" keyboardAware footer={footer}>
      <View style={styles.body}>
        <Text style={styles.label}>Tipo de documento</Text>
        <View style={styles.chips}>
          {DOC_TYPES.map((d) => {
            const active = docType === d.value;
            return (
              <TouchableOpacity
                key={d.value}
                style={[styles.chip, active && styles.chipActive]}
                onPress={() => {
                  setDocType(d.value);
                  setError(null);
                }}
                activeOpacity={ROW_PRESS_OPACITY}
                accessibilityRole="button"
                accessibilityState={{ selected: active }}
              >
                <Text style={[styles.chipText, active && styles.chipTextActive]}>{d.label}</Text>
              </TouchableOpacity>
            );
          })}
        </View>
        <Text style={styles.hint}>
          {isRuc ? 'Con RUC se emite una factura (F001).' : 'Se emite una boleta (B001).'}
        </Text>

        <Text style={styles.label}>Número de documento</Text>
        <TextInput
          style={styles.input}
          value={docNumber}
          onChangeText={(t) => {
            setDocNumber(isRuc || docType === '1' ? t.replace(/[^0-9]/g, '') : t);
            setError(null);
          }}
          placeholder={isRuc ? '20123456789' : docType === '1' ? '12345678' : 'Documento'}
          placeholderTextColor={colors.textSecondary}
          keyboardType={isRuc || docType === '1' ? 'number-pad' : 'default'}
          maxLength={isRuc ? 11 : 15}
        />

        <Text style={styles.label}>{isRuc ? 'Razón social' : 'Nombre completo'}</Text>
        <TextInput
          style={styles.input}
          value={name}
          onChangeText={setName}
          placeholder={isRuc ? 'Empresa SAC' : 'Juan Pérez'}
          placeholderTextColor={colors.textSecondary}
          maxLength={255}
        />

        <Text style={styles.label}>Dirección (opcional)</Text>
        <TextInput
          style={styles.input}
          value={address}
          onChangeText={setAddress}
          placeholder="Av. Principal 123"
          placeholderTextColor={colors.textSecondary}
          maxLength={255}
        />

        {!!error && <Text style={styles.error}>{error}</Text>}
      </View>
    </BottomSheet>
  );
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    body: { gap: 8 },
    label: {
      fontSize: 11.5,
      fontFamily: FONT_FAMILY.black,
      letterSpacing: 0.6,
      textTransform: 'uppercase',
      color: colors.textSecondary,
      marginTop: 6,
    },
    chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
    chip: {
      height: 42,
      paddingHorizontal: 16,
      borderRadius: 13,
      borderWidth: 1.5,
      borderColor: colors.controlBorder,
      alignItems: 'center',
      justifyContent: 'center',
    },
    chipActive: { backgroundColor: colors.primary, borderColor: colors.primary },
    chipText: { fontSize: 13.5, fontFamily: FONT_FAMILY.black, color: colors.textSecondary },
    chipTextActive: { color: '#fff' },
    hint: { fontSize: 11.5, fontFamily: FONT_FAMILY.bold, color: colors.textSecondary },
    input: {
      height: 50,
      paddingHorizontal: 14,
      borderWidth: 1.5,
      borderColor: colors.controlBorder,
      borderRadius: 15,
      fontSize: 15,
      fontFamily: FONT_FAMILY.extrabold,
      color: colors.primary,
    },
    error: { fontSize: 12, fontFamily: FONT_FAMILY.bold, color: colors.error, marginTop: 6 },
    cta: {
      height: 54,
      borderRadius: 16,
      backgroundColor: colors.chromeFill,
      alignItems: 'center',
      justifyContent: 'center',
    },
    ctaOff: { backgroundColor: colors.fill },
    ctaText: { fontSize: 16, fontFamily: FONT_FAMILY.black, color: colors.onChrome },
  });
