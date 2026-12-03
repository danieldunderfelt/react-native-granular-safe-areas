import { NavigationContainer } from '@react-navigation/native';
import { StatusBar } from 'expo-status-bar';
import { useMemo } from 'react';
import { Platform } from 'react-native';
import {
  SafeAreaProvider,
  SafeAreaScope,
} from 'react-native-granular-safe-areas';
import { fixtures } from 'react-native-granular-safe-areas/testing';
import { DeviceFrame } from './DeviceFrame';
import { linking, RootStack } from './navigation';
import { JsSheetProvider } from './overlays';
import {
  initialSettingsFromURL,
  SettingsProvider,
  useSettings,
  withLiveActivity,
} from './settings';

export default function App() {
  return (
    <SettingsProvider
      initial={
        Platform.OS === 'web'
          ? // On the web, start in the iPhone Duo simulation: browsers have no granular metrics of their own.
            initialSettingsFromURL({
              fixture: 'iPhoneDuoOuterPortraitWithTabBar',
            })
          : {}
      }
    >
      <SafeAreaProvider>
        <Root />
      </SafeAreaProvider>
    </SettingsProvider>
  );
}

function Root() {
  const { avoidance, overlay, fixture, liveActivity } = useSettings();
  const recorded = fixture ? fixtures[fixture] : null;
  const metrics = useMemo(
    () => (recorded && liveActivity ? withLiveActivity(recorded) : recorded),
    [recorded, liveActivity]
  );

  const navigation = (
    <JsSheetProvider>
      <NavigationContainer linking={linking}>
        <RootStack />
      </NavigationContainer>
    </JsSheetProvider>
  );

  // No scope is needed: views follow the app's window on their own. One only comes in to simulate a recorded
  // device, to compare with plain bands, or to draw the regions.
  const app =
    metrics || overlay || avoidance !== 'granular' ? (
      <SafeAreaScope
        // Remount when the simulated device changes, so nothing measured for the old one lingers.
        key={fixture ?? 'device'}
        mock={metrics}
        refine={avoidance === 'granular'}
        debug={overlay}
      >
        {navigation}
        <StatusBar style="dark" />
      </SafeAreaScope>
    ) : (
      <>
        {navigation}
        <StatusBar style="dark" />
      </>
    );

  return metrics ? <DeviceFrame metrics={metrics}>{app}</DeviceFrame> : app;
}
