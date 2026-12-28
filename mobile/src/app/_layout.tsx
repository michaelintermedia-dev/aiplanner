import { languageOf, setLocale, t } from '@shared/i18n'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import { KeyboardProvider } from 'react-native-keyboard-controller'
import { ShareIntentProvider } from 'expo-share-intent'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { DarkTheme, DefaultTheme, Stack, ThemeProvider } from 'expo-router'
import * as SplashScreen from 'expo-splash-screen'
import { StatusBar } from 'expo-status-bar'
import { useEffect } from 'react'
import { ApiError } from '@/api/client'
import { AuthProvider } from '@/auth/AuthProvider'
import { useAuth } from '@/auth/useAuth'
import { AuthScreen } from '@/components/AuthScreen'
import { CaptureDock } from '@/components/CaptureDock'
import { ShareIntake } from '@/components/ShareIntake'
import { catchMissedRecordLink } from '@/lib/recordLink'
import { applyLayoutDirection } from '@/lib/layoutDirection'
import { useNotifications } from '@/lib/useNotifications'
import { useColors } from '@/theme'
import { Wallpaper } from '@/components/Wallpaper'
import { useAccountAppearance } from '@/lib/appearance'
import { useAccountFirstDayOfWeek } from '@/lib/weekStart'

SplashScreen.preventAutoHideAsync()

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      // Retrying 4xx responses (validation, not found, auth) never helps.
      retry: (failureCount, error) => !(error instanceof ApiError && error.status >= 400 && error.status < 500) && failureCount < 2,
    },
  },
})

export default function RootLayout() {
  const c = useColors()
  // Screens are see-through: <Wallpaper> (the page colour or the skin's wallpaper) is behind them.
  const base = c.scheme === 'dark' ? DarkTheme : DefaultTheme
  return (
    // Gesture handler root: the floating toolbar's drag/swipe is a native pan gesture.
    <GestureHandlerRootView style={{ flex: 1 }}>
      {/* Keyboard-aware screens (Screen, sign-in) - the keyboard covered the fields. */}
      <KeyboardProvider>
      {/* Shares from other apps (Android share sheet) - kept here until signed in (ShareIntake). */}
      <ShareIntentProvider>
      <ThemeProvider value={{ ...base, colors: { ...base.colors, background: 'transparent', primary: c.accent } }}>
        <QueryClientProvider client={queryClient}>
          <AuthProvider>
            <StatusBar style="auto" />
            <Wallpaper>
              <Gate />
            </Wallpaper>
          </AuthProvider>
        </QueryClientProvider>
      </ThemeProvider>
      </ShareIntentProvider>
      </KeyboardProvider>
    </GestureHandlerRootView>
  )
}

/**
 * Shows the sign-in screen until there is a user. Signed in, a stack: the tabs
 * (Feed · Today · Calendar) at the bottom, with item screens and Settings pushed on top.
 */
function Gate() {
  const { user, zone } = useAuth()
  // The UI language follows the user's locale (the phone's before signing in).
  const language = languageOf(zone.locale)
  setLocale(zone.locale)

  useEffect(() => {
    if (user !== undefined) SplashScreen.hideAsync()
  }, [user])

  // Hebrew lays out right-to-left; switching direction reloads the app.
  useEffect(() => {
    if (user !== undefined) applyLayoutDirection(zone.locale)
  }, [user, zone.locale])

  if (user === undefined) return null
  // Keyed by language: a language change re-renders every screen.
  if (user === null) return <AuthScreen key={language} />

  return <SignedIn key={language} />
}

/**
 * The signed-in app; also keeps the phone's notifications in sync (Phase 4).
 * The new-entry toolbar floats over every screen (CaptureDock).
 */
function SignedIn() {
  const c = useColors()
  useNotifications()
  useAccountAppearance()
  useAccountFirstDayOfWeek()
  useEffect(() => void catchMissedRecordLink(), [])

  return (
    <CaptureDock>
      <ShareIntake />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: c.surface },
          headerTintColor: c.text,
          headerShadowVisible: false,
          contentStyle: { backgroundColor: c.page },
        }}>
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen name="task/[id]" options={{ title: t('kind.task') }} />
        <Stack.Screen name="appointment/[id]" options={{ title: t('kind.event') }} />
        <Stack.Screen name="note/[id]" options={{ title: t('kind.note') }} />
        <Stack.Screen name="settings" options={{ title: t('nav.settings') }} />
      </Stack>
    </CaptureDock>
  )
}
