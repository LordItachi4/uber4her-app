import { useEffect, useState } from 'react';
import { Linking, Modal, Pressable, Text, View } from 'react-native';
import { colors } from '../components/ui';

// In-app dialog used instead of Alert.alert, so it also works in the web preview.
export type DialogButton = { text: string; style?: 'default' | 'cancel' | 'destructive'; onPress?: () => void };
type DialogState = { title: string; message?: string; buttons: DialogButton[] } | null;

let setter: ((d: DialogState) => void) | null = null;

export function showDialog(title: string, message?: string, buttons?: DialogButton[]) {
  const d = { title, message, buttons: buttons?.length ? buttons : [{ text: 'OK' }] };
  if (setter) setter(d);
}

// tel:, sms: and wa.me links can fail (e.g. in a browser preview); show the target instead of crashing.
export async function openLink(url: string, fallbackLabel?: string) {
  try {
    await Linking.openURL(url);
  } catch {
    showDialog('Could not open link', fallbackLabel ?? url);
  }
}

export function DialogHost() {
  const [d, setD] = useState<DialogState>(null);
  useEffect(() => {
    setter = setD;
    return () => {
      setter = null;
    };
  }, []);
  if (!d) return null;
  return (
    <Modal transparent animationType="fade" onRequestClose={() => setD(null)}>
      <View style={{ flex: 1, backgroundColor: 'rgba(20,10,25,0.45)', justifyContent: 'center', padding: 24 }}>
        <View style={{ backgroundColor: '#fff', borderRadius: 14, padding: 20, maxWidth: 420, width: '100%', alignSelf: 'center' }}>
          <Text style={{ fontSize: 18, fontWeight: '700', color: colors.ink, marginBottom: 6 }}>{d.title}</Text>
          {d.message ? <Text style={{ color: colors.muted, marginBottom: 12, lineHeight: 21 }}>{d.message}</Text> : null}
          {d.buttons.map((b, i) => (
            <Pressable
              key={i}
              onPress={() => {
                setD(null);
                b.onPress?.();
              }}
              style={({ pressed }) => ({
                paddingVertical: 12,
                borderTopWidth: i === 0 ? 0 : 1,
                borderColor: colors.line,
                opacity: pressed ? 0.6 : 1,
              })}
            >
              <Text
                style={{
                  textAlign: 'center',
                  fontSize: 16,
                  fontWeight: b.style === 'cancel' ? '400' : '600',
                  color: b.style === 'destructive' ? colors.danger : b.style === 'cancel' ? colors.muted : colors.accent,
                }}
              >
                {b.text}
              </Text>
            </Pressable>
          ))}
        </View>
      </View>
    </Modal>
  );
}
