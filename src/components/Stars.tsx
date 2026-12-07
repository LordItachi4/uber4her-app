import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { Button, Field, colors, s } from './ui';

// "★ 4.8 (12)" or "New" when nobody has rated yet.
export function RatingBadge({ avg, count }: { avg: number | null | undefined; count: number | null | undefined }) {
  if (!count || avg == null) return <Text style={{ color: colors.muted, fontSize: 13 }}>New</Text>;
  return (
    <Text style={{ color: colors.ink, fontSize: 13 }}>
      <Text style={{ color: '#c98a00' }}>★</Text> {Number(avg).toFixed(1)} ({count})
    </Text>
  );
}

// Tap 1 to 5 stars, optional comment, then send.
export function RateBox({ title, onSubmit }: { title: string; onSubmit: (stars: number, comment: string) => Promise<void> }) {
  const [stars, setStars] = useState(0);
  const [comment, setComment] = useState('');
  const [busy, setBusy] = useState(false);
  const words = ['', 'Bad', 'Not great', 'OK', 'Good', 'Excellent'];

  return (
    <View>
      <Text style={s.label}>{title}</Text>
      <View style={{ flexDirection: 'row', gap: 6, marginVertical: 6 }} accessibilityRole="adjustable">
        {[1, 2, 3, 4, 5].map((n) => (
          <Pressable key={n} onPress={() => setStars(n)} hitSlop={6} accessibilityLabel={`${n} star${n > 1 ? 's' : ''}`}>
            <Text style={{ fontSize: 34, color: n <= stars ? '#e0a100' : colors.line }}>★</Text>
          </Pressable>
        ))}
      </View>
      <Text style={[s.hint, { marginTop: 0, marginBottom: 8 }]}>{stars ? words[stars] : 'Tap the stars'}</Text>
      <Field label="Comment (optional)" value={comment} onChangeText={setComment} placeholder="What went well, or what should change?" multiline />
      <Button
        title="Send rating"
        disabled={!stars}
        busy={busy}
        onPress={async () => {
          setBusy(true);
          await onSubmit(stars, comment);
          setBusy(false);
        }}
      />
    </View>
  );
}
