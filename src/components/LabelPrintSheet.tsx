import { useEffect, useMemo, useState } from 'react';
import { Alert, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors } from '../theme/colors';
import { FONT_SIZE, FONT_FAMILY, SPACING } from '../theme/tokens';
import { usePrinter } from '../context/PrinterContext';
import {
  DEFAULT_LABEL_FIELDS,
  fetchLabelPayload,
  LABEL_SIZE,
  labelHasContent,
  type LabelFields,
  type LabelRequestItem,
} from '../api/admin/labels';
import { formatPrice } from '../utils/format';
import { hapticSuccess } from '../utils/haptics';
import BottomSheet from './BottomSheet';
import Button from './Button';
import Chip, { ChipRow } from './Chip';
import QuantityStepper from './QuantityStepper';
import type { AdminProductDetail, AdminVariation } from '../types';

type Props = {
  visible: boolean;
  onClose: () => void;
  product: AdminProductDetail;
  variations: AdminVariation[];
  /** How to name a variation — owned by the caller, which already has it. */
  variationLabel: (v: AdminVariation) => string;
  /** No printer connected: hand the user back to the picker. The parent swaps
   *  the sheets rather than nesting two modals. */
  onConnectPrinter: () => void;
};

// One printable row. A simple product prints one label; a variable product
// prints one per variation, because the code, the price and the attributes on
// the sticker are the variation's, not the parent's.
type LabelRow = {
  key: string;
  title: string;
  code: string;
  price: number;
  productId: number;
  variationId: number | null;
};

// Choosing what to print and how many of each. The label itself is rendered by
// the server — layout, QR and printer dialect live there — so this screen only
// ever picks quantities and pipes the bytes it gets back.
export default function LabelPrintSheet({
  visible,
  onClose,
  product,
  variations,
  variationLabel,
  onConnectPrinter,
}: Props) {
  const printer = usePrinter();
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [printing, setPrinting] = useState(false);
  // Which attribute types (Color, Talla, …) get printed on the sticker — one
  // choice for the whole batch. Only meaningful for variable products; a simple
  // one has no attributes to pick.
  const [printedAttributeIds, setPrintedAttributeIds] = useState<number[]>([]);
  // Which sections of the sticker get printed (name, price, QR, code as text).
  const [fields, setFields] = useState<LabelFields>(DEFAULT_LABEL_FIELDS);

  const rows = useMemo<LabelRow[]>(() => {
    if (product.type !== 'variable') {
      return [
        {
          key: 'product',
          title: product.name,
          code: product.code,
          price: product.finalPrice,
          productId: product.id,
          variationId: null,
        },
      ];
    }
    return variations.map((v) => ({
      key: `v${v.id}`,
      title: variationLabel(v),
      code: v.code,
      price: v.finalPrice,
      productId: product.id,
      variationId: v.id,
    }));
  }, [product, variations, variationLabel]);

  // Start from zero every time it opens: reopening with the last batch still
  // filled in is how you print 50 stickers you didn't want.
  useEffect(() => {
    if (visible) {
      setQuantities({});
      // Default to every attribute on — same sticker the batch printed before
      // this control existed. The admin turns off the ones they don't want.
      setPrintedAttributeIds(product.attributes.map((a) => a.id));
      setFields(DEFAULT_LABEL_FIELDS);
    }
  }, [visible, product.attributes]);

  function toggleAttribute(id: number) {
    setPrintedAttributeIds((prev) =>
      prev.includes(id) ? prev.filter((a) => a !== id) : [...prev, id]
    );
  }

  function toggleField(key: keyof LabelFields) {
    setFields((prev) => ({ ...prev, [key]: !prev[key] }));
  }

  const total = Object.values(quantities).reduce((n, q) => n + q, 0);
  // A real attribute of this product to show the two formats with, e.g.
  // "Talla: M" vs "M". Null when no attribute is printed (then the choice is moot).
  const formatSample = useMemo(() => {
    const attr = product.attributes.find((a) => printedAttributeIds.includes(a.id));
    const value = attr?.values[0]?.value;
    return attr && value ? { name: attr.name, value } : null;
  }, [product.attributes, printedAttributeIds]);
  // Everything switched off is a 422 (and would waste roll): block it here.
  const hasContent = labelHasContent(fields);

  function step(key: string, delta: number) {
    setQuantities((prev) => {
      const next = Math.max(0, (prev[key] ?? 0) + delta);
      return { ...prev, [key]: next };
    });
  }

  async function handlePrint() {
    const items: LabelRequestItem[] = rows
      .filter((r) => (quantities[r.key] ?? 0) > 0)
      .map((r) => ({
        productId: r.productId,
        variationId: r.variationId,
        quantity: quantities[r.key],
      }));
    if (items.length === 0 || !hasContent) return;

    setPrinting(true);
    try {
      // Only send the choice when there are attributes to choose from; a simple
      // product has none, and then the field is meaningless.
      const { payload, encoding } = await fetchLabelPayload(
        items,
        product.attributes.length > 0 ? printedAttributeIds : undefined,
        fields
      );

      // The server skips a line whose product vanished, so a batch can come
      // back empty. Writing it would "succeed" and print nothing — identical,
      // from the counter, to a broken printer.
      if (!payload) {
        Alert.alert(
          'No hay nada que imprimir',
          'El servidor no generó ninguna etiqueta. Puede que el producto haya cambiado; vuelve a abrir el detalle.'
        );
        return;
      }

      await printer.printPayload(payload, encoding);
      hapticSuccess();
      onClose();
    } catch (e: any) {
      // An Alert, not a line at the bottom of the sheet: with several variations
      // that text sits below the fold, so a failure looked like nothing happened.
      Alert.alert(
        'No se pudo imprimir',
        e?.message ?? 'Revisa que la impresora esté encendida y en rango.'
      );
    } finally {
      setPrinting(false);
    }
  }

  const canPrint = printer.supported && printer.connected;

  return (
    <BottomSheet
      visible={visible}
      onClose={onClose}
      title="Imprimir etiquetas"
      scrollable
      footer={
        canPrint ? (
          <Button
            label={
              !hasContent
                ? 'Elige qué imprimir'
                : total === 0
                  ? 'Elige una cantidad'
                  : `Imprimir ${total} etiqueta${total === 1 ? '' : 's'}`
            }
            icon="print-outline"
            onPress={handlePrint}
            disabled={total === 0 || !hasContent}
            loading={printing}
          />
        ) : (
          <Button label="Conectar impresora" icon="bluetooth-outline" onPress={onConnectPrinter} />
        )
      }
    >
      {!printer.supported ? (
        <Text style={styles.note}>
          Esta versión de la app no puede usar Bluetooth. Instala el build con soporte de impresora
          para imprimir etiquetas.
        </Text>
      ) : !printer.connected ? (
        <Text style={styles.note}>
          No hay una impresora conectada. Conéctala para imprimir las etiquetas de este producto.
        </Text>
      ) : (
        <>
          {/* Where this is going, said out loud: the same connection prints
              80mm receipts, and a receipt printer would spit out garbage for a
              30x20mm label. */}
          <View style={styles.target}>
            <Ionicons name="print" size={14} color={colors.textSecondary} />
            <Text style={styles.targetText} numberOfLines={1}>
              {printer.device?.name} · etiqueta {LABEL_SIZE.widthMm}×{LABEL_SIZE.heightMm}mm
            </Text>
          </View>

          {/* What goes on the sticker — one choice for the whole batch. */}
          <View style={styles.attrBlock}>
            <Text style={styles.attrCaption}>Contenido de la etiqueta</Text>
            <ChipRow>
              <Chip label="Nombre" active={fields.showName} onPress={() => toggleField('showName')} />
              <Chip label="Precio" active={fields.showPrice} onPress={() => toggleField('showPrice')} />
              <Chip label="QR" active={fields.showQr} onPress={() => toggleField('showQr')} />
              <Chip
                label="Código en texto"
                active={fields.showCodeText}
                onPress={() => toggleField('showCodeText')}
              />
            </ChipRow>
            {!hasContent && (
              <Text style={styles.attrHint}>Elige al menos una opción para imprimir.</Text>
            )}
          </View>

          {/* Which attributes land on the sticker — one choice for the whole
              batch. Off = that attribute is left off every label. Hidden for a
              simple product, which has none. */}
          {product.attributes.length > 0 && (
            <View style={styles.attrBlock}>
              <Text style={styles.attrCaption}>Atributos en la etiqueta</Text>
              <ChipRow>
                {product.attributes.map((a) => (
                  <Chip
                    key={a.id}
                    label={a.name}
                    active={printedAttributeIds.includes(a.id)}
                    onPress={() => toggleAttribute(a.id)}
                  />
                ))}
              </ChipRow>
              {printedAttributeIds.length === 0 && (
                <Text style={styles.attrHint}>
                  La etiqueta saldrá sin atributos.
                </Text>
              )}
              {/* How each attribute reads. Only a format choice, so it hides when
                  no attribute is printed. */}
              {formatSample && (
                <Text style={styles.attrCaption}>Formato de los atributos</Text>
              )}
              {formatSample && (
                <ChipRow>
                  <Chip
                    label={`${formatSample.name}: ${formatSample.value}`}
                    active={fields.showAttributeNames}
                    onPress={() => setFields((prev) => ({ ...prev, showAttributeNames: true }))}
                  />
                  <Chip
                    label={formatSample.value}
                    active={!fields.showAttributeNames}
                    onPress={() => setFields((prev) => ({ ...prev, showAttributeNames: false }))}
                  />
                </ChipRow>
              )}
            </View>
          )}

          {rows.length === 0 ? (
            <Text style={styles.note}>
              Este producto no tiene variaciones todavía. Agrega la primera para poder imprimir sus
              etiquetas.
            </Text>
          ) : (
            rows.map((row, index) => (
              <View key={row.key} style={[styles.row, index > 0 && styles.rowBorder]}>
                <View style={styles.info}>
                  <Text style={styles.title} numberOfLines={2}>
                    {row.title}
                  </Text>
                  <Text style={styles.meta} numberOfLines={1}>
                    {row.code} · {formatPrice(row.price)}
                  </Text>
                </View>
                <QuantityStepper
                  value={quantities[row.key] ?? 0}
                  onDecrement={() => step(row.key, -1)}
                  onIncrement={() => step(row.key, 1)}
                  canDecrement={(quantities[row.key] ?? 0) > 0}
                />
              </View>
            ))
          )}
        </>
      )}
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  note: { fontFamily: FONT_FAMILY.regular, fontSize: FONT_SIZE.bodySm, color: colors.textSecondary, paddingVertical: SPACING.md },
  target: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.xs,
    paddingBottom: SPACING.md,
  },
  targetText: { fontFamily: FONT_FAMILY.regular, fontSize: FONT_SIZE.caption, color: colors.textSecondary, flexShrink: 1 },
  attrBlock: { marginBottom: SPACING.xs },
  attrCaption: { fontFamily: FONT_FAMILY.regular, fontSize: FONT_SIZE.caption, color: colors.textSecondary },
  attrHint: { fontFamily: FONT_FAMILY.regular,
    fontSize: FONT_SIZE.micro,
    color: colors.textSecondary,
    marginTop: SPACING.xs,
    marginBottom: SPACING.sm,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: SPACING.md,
    paddingVertical: SPACING.md,
  },
  rowBorder: { borderTopWidth: 1, borderTopColor: colors.border },
  info: { flex: 1 },
  title: { fontSize: FONT_SIZE.body, fontFamily: FONT_FAMILY.medium, color: colors.textPrimary },
  meta: { fontFamily: FONT_FAMILY.regular, fontSize: FONT_SIZE.caption, color: colors.textSecondary, marginTop: SPACING.hairline },
});
