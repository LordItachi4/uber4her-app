// Page frame for driver screens: warm white page, scrolls, safe-area padding at the bottom.
import type { ReactNode } from 'react';
import { RefreshControl, ScrollView, View } from 'react-native';
import { dc, space } from '../theme';

export function DriverScreen({ children, onRefresh, refreshing = false }: { children: ReactNode; onRefresh?: () => void; refreshing?: boolean }) {
  return (
    <View style={{ flex: 1, backgroundColor: dc.page }}>
      <ScrollView
        contentContainerStyle={{ padding: space.l, paddingBottom: space.xxl * 2, width: '100%', maxWidth: 640, alignSelf: 'center' }}
        keyboardShouldPersistTaps="handled"
        refreshControl={onRefresh ? <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={dc.accentText} /> : undefined}
      >
        {children}
      </ScrollView>
    </View>
  );
}
