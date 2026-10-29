import { useCallback, useState } from 'react';
import { ActivityIndicator, Alert, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import type { Palette } from '../theme/colors';
import { useTheme, useThemedStyles } from '../theme/theme';
import { FONT_FAMILY, ROW_PRESS_OPACITY } from '../theme/tokens';
import { formatPrice } from '../utils/format';
import { fetchSummaries, sendSummary, pollSummary } from '../api/admin/summaries';
import { ApiError } from '../api/client';
import { useToast } from '../context/ToastContext';
import PushedHeader from '../components/PushedHeader';
import LoadingState from '../components/LoadingState';
import EmptyState from '../components/EmptyState';
import type { SunatSummary, SunatSummaryStatus, SunatPendingDate } from '../types';

// Parse a YYYY-MM-DD as a LOCAL date (not UTC) so it doesn't slip to the previous
// day, then render it in Spanish ("sáb 28 oct 2026").
function formatYmd(ymd: string): string {
  const [y, m, d] = ymd.split('-').map(Number);
  if (!y || !m || !d) return ymd;
  const date = new Date(y, m - 1, d);
  return date.toLocaleDateString('es-PE', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

function formatTime(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (isNaN(d.getTime())) return null;
  return d.toLocaleTimeString('es-PE', { hour: '2-digit', minute: '2-digit' });
}

const STATUS: Record<
  SunatSummaryStatus,
  { label: string; icon: keyof typeof Ionicons.glyphMap; fg: keyof Palette; bg: keyof Palette }
> = {
  pending: { label: 'Pendiente', icon: 'time-outline', fg: 'textSecondary', bg: 'fill' },
  accepted: { label: 'Aceptado', icon: 'checkmark-circle', fg: 'success', bg: 'successSoft' },
  rejected: { label: 'Rechazado', icon: 'close-circle', fg: 'error', bg: 'errorSoft' },
  failed: { label: 'Falló', icon: 'alert-circle', fg: 'warning', bg: 'warningSoft' },
};

export default function AdminSummariesScreen() {
  const navigation = useNavigation();
  const styles = useThemedStyles(makeStyles);
  const colors = useTheme();
  const { showToast } = useToast();

  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(false);
  const [summaries, setSummaries] = useState<SunatSummary[]>([]);
  const [pending, setPending] = useState<SunatPendingDate[]>([]);
  // The date currently being sent, or the id being polled — to spin + disable.
  const [sendingDate, setSendingDate] = useState<string | null>(null);
  const [pollingId, setPollingId] = useState<number | null>(null);

  const load = useCallback(async () => {
    try {
      const res = await fetchSummaries();
      setSummaries(res.items);
      setPending(res.pendingByDate);
      setError(false);
    } catch {
      setError(true);
    } finally {
      setLoading(false);
    }
  }, []);

  useFocusEffect(
    useCallback(() => {
      let active = true;
      setLoading(true);
      fetchSummaries()
        .then((res) => {
          if (!active) return;
          setSummaries(res.items);
          setPending(res.pendingByDate);
          setError(false);
        })
        .catch(() => active && setError(true))
        .finally(() => active && setLoading(false));
      return () => {
        active = false;
      };
    }, [])
  );

  async function send(fecha: string) {
    if (sendingDate) return; // one send at a time
    setSendingDate(fecha);
    try {
      await sendSummary(fecha);
      showToast('Resumen enviado — esperando confirmación de SUNAT', 'cloud-upload');
      await load();
    } catch (e) {
      if (e instanceof ApiError) {
        if (e.status === 401) return;
        if (e.status === 404) {
          showToast('No hay boletas pendientes para esa fecha', 'information-circle');
          await load();
        } else if (e.status === 503) {
          Alert.alert('SUNAT no disponible', 'Pedí al administrador de plataforma que configure las credenciales de APIsPerú.');
        } else {
          Alert.alert('No se pudo enviar', e.message);
        }
      } else {
        Alert.alert('Error', 'Ocurrió un error. Inténtalo de nuevo.');
      }
    } finally {
      setSendingDate(null);
    }
  }

  async function poll(id: number) {
    if (pollingId) return;
    setPollingId(id);
    try {
      const s = await pollSummary(id);
      if (s.status === 'accepted') showToast('Resumen aceptado por SUNAT', 'checkmark-circle');
      else if (s.status === 'pending') showToast('Sigue pendiente en SUNAT', 'time');
      else if (s.status === 'rejected') showToast('SUNAT rechazó el resumen', 'close-circle');
      else showToast('El envío falló — puedes reintentar', 'alert-circle');
      await load();
    } catch (e) {
      if (e instanceof ApiError) {
        if (e.status === 401) return;
        if (e.status === 409) {
          await load(); // state changed elsewhere (another admin or the cron)
        } else if (e.status === 503) {
          Alert.alert('SUNAT no disponible', 'APIsPerú no respondió. Inténtalo más tarde.');
        } else {
          Alert.alert('No se pudo consultar', e.message);
        }
      } else {
        Alert.alert('Error', 'Ocurrió un error. Inténtalo de nuevo.');
      }
    } finally {
      setPollingId(null);
    }
  }

  return (
    <View style={styles.container}>
      <PushedHeader
        title="Resúmenes SUNAT"
        subtitle="Declaración diaria de boletas"
        onBack={() => navigation.goBack()}
      />

      {loading ? (
        <LoadingState />
      ) : error ? (
        <EmptyState icon="cloud-offline-outline" title="No se pudo cargar" message="Revisa tu conexión e inténtalo de nuevo." />
      ) : (
        <ScrollView contentContainerStyle={styles.scroll} showsVerticalScrollIndicator={false}>
          {/* (A) Days with boletas still pending declaration */}
          {pending.length > 0 && (
            <View style={styles.section}>
              <View style={styles.warnHead}>
                <Ionicons name="warning-outline" size={18} color={colors.warning} />
                <Text style={styles.warnTitle}>Boletas pendientes de declarar</Text>
              </View>
              <Text style={styles.warnHint}>
                El sistema las envía solo a la 01:00. Si querés adelantarlo, tocá "Enviar resumen".
              </Text>
              {pending.map((p) => (
                <View key={p.fecha} style={styles.pendCard}>
                  <View style={styles.pendTexts}>
                    <Text style={styles.pendDate}>{formatYmd(p.fecha)}</Text>
                    <Text style={styles.pendMeta}>
                      {p.count} boleta{p.count === 1 ? '' : 's'} · {formatPrice(p.total)}
                    </Text>
                  </View>
                  <TouchableOpacity
                    style={[styles.sendBtn, !!sendingDate && styles.btnOff]}
                    onPress={() => send(p.fecha)}
                    disabled={!!sendingDate}
                    activeOpacity={ROW_PRESS_OPACITY}
                    accessibilityRole="button"
                  >
                    {sendingDate === p.fecha ? (
                      <ActivityIndicator size="small" color="#16213A" />
                    ) : (
                      <Text style={styles.sendText}>Enviar resumen</Text>
                    )}
                  </TouchableOpacity>
                </View>
              ))}
            </View>
          )}

          {/* (B) History of summaries */}
          <View style={styles.section}>
            <Text style={styles.overline}>Histórico</Text>
            {summaries.length === 0 ? (
              <View style={styles.card}>
                <Text style={styles.emptyNote}>Todavía no hay resúmenes enviados.</Text>
              </View>
            ) : (
              summaries.map((s) => {
                const st = STATUS[s.status];
                const sentT = formatTime(s.sentAt);
                const accT = formatTime(s.acceptedAt);
                return (
                  <View key={s.id} style={styles.card}>
                    <View style={styles.cardTop}>
                      <Text style={styles.rcNumber}>{s.displayNumber}</Text>
                      <View style={[styles.badge, { backgroundColor: colors[st.bg] as string }]}>
                        <Ionicons name={st.icon} size={13} color={colors[st.fg] as string} />
                        <Text style={[styles.badgeText, { color: colors[st.fg] as string }]}>{st.label}</Text>
                      </View>
                    </View>
                    <Text style={styles.cardDate}>{formatYmd(s.fecha)}</Text>
                    <Text style={styles.cardMeta}>
                      {s.invoiceCount} boleta{s.invoiceCount === 1 ? '' : 's'} · {formatPrice(s.totalAmount)}
                    </Text>
                    {(sentT || accT) && (
                      <Text style={styles.cardTimes}>
                        {sentT ? `Enviado ${sentT}` : ''}
                        {accT ? ` · Aceptado ${accT}` : ''}
                      </Text>
                    )}
                    {!!s.errorMessage && <Text style={styles.cardError}>{s.errorMessage}</Text>}
                    {s.isPollable && (
                      <TouchableOpacity
                        style={[styles.pollBtn, !!pollingId && styles.btnOff]}
                        onPress={() => poll(s.id)}
                        disabled={!!pollingId}
                        activeOpacity={ROW_PRESS_OPACITY}
                        accessibilityRole="button"
                      >
                        {pollingId === s.id ? (
                          <ActivityIndicator size="small" color={colors.primary} />
                        ) : (
                          <>
                            <Ionicons name="refresh" size={15} color={colors.primary} />
                            <Text style={styles.pollText}>Consultar estado</Text>
                          </>
                        )}
                      </TouchableOpacity>
                    )}
                  </View>
                );
              })
            )}
          </View>
        </ScrollView>
      )}
    </View>
  );
}

const makeStyles = (colors: Palette) =>
  StyleSheet.create({
    container: { flex: 1, backgroundColor: colors.background },
    scroll: { padding: 18, gap: 18, paddingBottom: 28 },
    section: { gap: 10 },
    overline: {
      fontSize: 11.5,
      fontFamily: FONT_FAMILY.black,
      letterSpacing: 0.8,
      textTransform: 'uppercase',
      color: 'rgba(22, 33, 58, 0.45)',
      paddingHorizontal: 4,
    },

    // Pending widget (amber)
    warnHead: { flexDirection: 'row', alignItems: 'center', gap: 8 },
    warnTitle: { fontSize: 15, fontFamily: FONT_FAMILY.black, color: colors.warning },
    warnHint: { fontSize: 12.5, fontFamily: FONT_FAMILY.bold, color: colors.textSecondary, lineHeight: 17 },
    pendCard: {
      flexDirection: 'row',
      alignItems: 'center',
      gap: 12,
      backgroundColor: colors.warningSoft,
      borderRadius: 16,
      borderWidth: 1,
      borderColor: '#FDE9C8',
      padding: 14,
    },
    pendTexts: { flex: 1, minWidth: 0 },
    pendDate: { fontSize: 14.5, fontFamily: FONT_FAMILY.black, color: colors.primary },
    pendMeta: { fontSize: 12.5, fontFamily: FONT_FAMILY.bold, color: colors.textSecondary, marginTop: 2 },
    sendBtn: {
      minWidth: 120,
      height: 40,
      paddingHorizontal: 14,
      borderRadius: 13,
      backgroundColor: '#FFC20E',
      alignItems: 'center',
      justifyContent: 'center',
    },
    sendText: { fontSize: 13.5, fontFamily: FONT_FAMILY.black, color: '#16213A' },
    btnOff: { opacity: 0.5 },

    // History cards
    card: {
      backgroundColor: colors.surface,
      borderRadius: 18,
      padding: 15,
      gap: 3,
      shadowColor: '#16213a',
      shadowOpacity: 0.07,
      shadowRadius: 3,
      shadowOffset: { width: 0, height: 1 },
      elevation: 1,
    },
    cardTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 },
    rcNumber: { flex: 1, fontSize: 15, fontFamily: FONT_FAMILY.black, color: colors.primary },
    badge: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 9, paddingVertical: 4, borderRadius: 999 },
    badgeText: { fontSize: 11.5, fontFamily: FONT_FAMILY.black },
    cardDate: { fontSize: 13, fontFamily: FONT_FAMILY.bold, color: colors.textSecondary, marginTop: 2 },
    cardMeta: { fontSize: 13, fontFamily: FONT_FAMILY.extrabold, color: colors.primary },
    cardTimes: { fontSize: 11.5, fontFamily: FONT_FAMILY.bold, color: colors.textSecondary, marginTop: 1 },
    cardError: { fontSize: 12, fontFamily: FONT_FAMILY.bold, color: colors.error, marginTop: 3, lineHeight: 16 },
    pollBtn: {
      flexDirection: 'row',
      alignItems: 'center',
      justifyContent: 'center',
      gap: 7,
      height: 40,
      borderRadius: 13,
      borderWidth: 1.5,
      borderColor: colors.controlBorder,
      marginTop: 8,
    },
    pollText: { fontSize: 13.5, fontFamily: FONT_FAMILY.black, color: colors.primary },
    emptyNote: { fontSize: 13, fontFamily: FONT_FAMILY.bold, color: colors.textSecondary, textAlign: 'center' },
  });
