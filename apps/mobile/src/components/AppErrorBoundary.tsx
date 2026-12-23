import React from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { posText } from '../i18n/catalog';
import { reportScreenError } from '../lib/crashReport';

/**
 * Replaces the whole app when a screen fails to render. Nothing can be sold from here, and saved
 * sales with an unknown result are not touched. Opening the app again starts at the cashier PIN.
 */
export class AppErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { failed: boolean }
> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    reportScreenError('POS_SCREEN_CRASHED', error);
  }

  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <View style={styles.page} accessibilityRole="alert">
        <Text style={styles.title}>{posText('หน้าจอขายขัดข้อง')}</Text>
        <Text style={styles.body}>
          {posText('หากกำลังรับเงิน ห้ามรับเงินซ้ำ ตรวจบิลล่าสุดในประวัติการขายก่อนสร้างบิลใหม่')}
        </Text>
        <Pressable
          accessibilityRole="button"
          style={styles.button}
          onPress={() => this.setState({ failed: false })}
        >
          <Text style={styles.buttonText}>{posText('เปิดหน้าจอใหม่')}</Text>
        </Pressable>
      </View>
    );
  }
}

// Fixed colours: the theme lives inside the tree that has just failed.
const styles = StyleSheet.create({
  page: { flex: 1, justifyContent: 'center', padding: 24, backgroundColor: '#ffffff' },
  title: { fontSize: 22, fontWeight: '700', color: '#111827', textAlign: 'center' },
  body: { marginTop: 12, fontSize: 16, lineHeight: 24, color: '#374151', textAlign: 'center' },
  button: { marginTop: 24, minHeight: 48, borderRadius: 8, justifyContent: 'center', backgroundColor: '#1d4ed8' },
  buttonText: { color: '#ffffff', fontSize: 16, fontWeight: '600', textAlign: 'center' },
});
