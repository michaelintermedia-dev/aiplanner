import Ionicons from '@expo/vector-icons/Ionicons'
import { periodTitle, stepPeriod, visibleDays } from '@shared/calendar'
import { dateKey, formatDateKey, formatTime, todayKey } from '@shared/dates'
import { eventPassed } from '@shared/feed'
import type { CalendarItem, CalendarView } from '@shared/types'
import { useQuery } from '@tanstack/react-query'
import { router, useNavigation } from 'expo-router'
import { useEffect, useMemo, useState } from 'react'
import { Pressable, StyleSheet, Text, View, I18nManager } from 'react-native'
import { GestureDetector } from 'react-native-gesture-handler'
import Animated from 'react-native-reanimated'
import { calendarApi } from '@/api/endpoints'
import { useAuth } from '@/auth/useAuth'
import { KIND_ICON } from '@/components/kindIcons'
import { Screen } from '@/components/Screen'
import { Row } from '@/components/ui'
import { useColors, type Colors } from '@/theme'
import { t } from '@shared/i18n'
import { useFirstDayOfWeek } from '@/lib/weekStart'
import { useNow } from '@/lib/useNow'
import { useSwipeNav } from '@/lib/useSwipeNav'

const isClosed = (item: CalendarItem) => item.status === 'Completed' || item.status === 'Cancelled'
/** Ended events look like completed items. */
const isPassed = (item: CalendarItem) => item.itemType === 'Appointment' && eventPassed(item)

/**
 * Same controls as the web calendar (Day / Week / Month, ‹ Today ›, same
 * period title), laid out like a standard phone calendar: Month is a grid of
 * days with dots, Week a strip of days, and the selected day's items are
 * listed underneath in every view.
 */
/** Chevrons point the other way in right-to-left layouts. */
const flip = I18nManager.isRTL ? { transform: [{ scaleX: -1 }] } : undefined

export default function CalendarScreen() {
  // Weeks are laid out from the chosen first day: re-render when it changes.
  useFirstDayOfWeek()
  const c = useColors()
  const { zone } = useAuth()
  // A day picked by hand counts only on the day it was picked: left open overnight, the calendar
  // moves on to the new today (it showed yesterday - bug fix 2026-12-26). useNow re-renders it.
  useNow()
  const today = todayKey(zone.timeZone)
  // Month only (user's call, 2026-11-09): a single day is the Today screen.
  const view = 'month' as CalendarView
  const [picked, setPicked] = useState<{ day: string; on: string } | null>(null)
  const selected = picked?.on === today ? picked.day : today
  const setSelected = (day: string) => setPicked({ day, on: today })
  // Tapping the Calendar tab opens it on today (the web's does); back from an item keeps the picked day.
  const navigation = useNavigation()
  useEffect(() => navigation.addListener('tabPress' as never, () => setPicked(null)), [navigation])
  const days = visibleDays(view, selected)

  const { data, error } = useQuery({
    queryKey: ['calendar', view, view === 'month' ? selected.slice(0, 7) : days[0]],
    queryFn: () => calendarApi.get(view, selected),
  })

  const itemsByDay = useMemo(() => {
    const map = new Map<string, CalendarItem[]>()
    for (const item of data?.items ?? []) {
      const key = dateKey(item.startUtc, zone.timeZone)
      map.set(key, [...(map.get(key) ?? []), item])
    }
    return map
  }, [data, zone.timeZone])

  const selectedItems = itemsByDay.get(selected) ?? []
  const move = (direction: 1 | -1) => {
    const next = stepPeriod(view, selected, direction)
    // Back in the current week/month? Select today rather than the 1st.
    const backToNow =
      view === 'month' ? next.slice(0, 7) === today.slice(0, 7) : view === 'week' && visibleDays('week', next).includes(today)
    setSelected(backToNow ? today : next)
  }
  // Swipe sideways (the grid or the day's list) = the arrows.
  const swipe = useSwipeNav(move, 2)

  return (
    <Screen>
      {/* The calendar itself (views, period, grid) on one frosted panel when there's a wallpaper. */}
      <View style={[styles.calendar, c.panel]}>

      <View style={styles.header}>
        <Text style={[styles.title, { color: c.text }, c.pill]} numberOfLines={1}>
          {periodTitle(view, selected, zone.locale)}
        </Text>
        <Pressable onPress={() => move(-1)} hitSlop={8} accessibilityRole="button" accessibilityLabel={t('calendar.previous')}>
          <Ionicons name="chevron-back" size={24} color={c.text} style={flip} />
        </Pressable>
        <Pressable
          onPress={() => setSelected(today)}
          style={[styles.todayButton, { borderColor: c.border }]}
          accessibilityRole="button">
          <Text style={{ color: c.text }}>{t('date.today')}</Text>
        </Pressable>
        <Pressable onPress={() => move(1)} hitSlop={8} accessibilityRole="button" accessibilityLabel={t('calendar.next')}>
          <Ionicons name="chevron-forward" size={24} color={c.text} style={flip} />
        </Pressable>
      </View>
      {error && <Text style={{ color: c.danger }}>{error.message}</Text>}

      {view !== 'day' && (
        <GestureDetector gesture={swipe.gestures[0]}>
        <Animated.View style={swipe.style}>
          <View style={styles.week}>
            {days.slice(0, 7).map((d) => (
              <Text key={d} style={[styles.weekday, { color: c.muted }]}>
                {formatDateKey(d, zone.locale, { weekday: 'narrow' })}
              </Text>
            ))}
          </View>
          <View style={styles.grid}>
            {days.map((d) => (
              <DayCell
                key={d}
                day={d}
                items={itemsByDay.get(d) ?? []}
                isToday={d === today}
                isSelected={d === selected}
                outside={view === 'month' && d.slice(0, 7) !== selected.slice(0, 7)}
                tall={view === 'week'}
                onPress={() => setSelected(d)}
                c={c}
              />
            ))}
          </View>
        </Animated.View>
        </GestureDetector>
      )}
      </View>

      <GestureDetector gesture={swipe.gestures[1]}>
      <Animated.View style={[{ gap: 6, minHeight: 240 }, swipe.style]}>
        <Text style={[styles.dayTitle, { color: selected === today ? c.accent : c.muted }, c.pillStart]}>
          {formatDateKey(selected, zone.locale, { weekday: 'long', day: 'numeric', month: 'long' })}
          {selected === today ? ` · ${t('date.today')}` : ''}
        </Text>
        {selectedItems.length > 0 ? (
          <View style={[styles.list, { backgroundColor: c.surface, borderColor: c.border }]}>
            {selectedItems.map((item, i) => (
              <Pressable
                key={item.id}
                onPress={() =>
                  router.push({
                    pathname: item.itemType === 'Task' ? '/task/[id]' : '/appointment/[id]',
                    // One date of a repeating event: open it at that date (Skip is there).
                    params: item.repeats && item.itemType === 'Appointment' ? { id: item.id, at: item.startUtc } : { id: item.id },
                  })
                }
                accessibilityRole="button">
                <Row last={i === selectedItems.length - 1}>
                  <Ionicons
                    name={item.itemType === 'Appointment' ? KIND_ICON.Appointment : item.status === 'Completed' ? 'checkbox' : 'square-outline'}
                    size={20}
                    color={item.itemType === 'Appointment' ? c.appointment : c.task}
                  />
                  <Text style={[styles.time, { color: c.muted }]}>{item.hasTime ? formatTime(item.startUtc, zone) : t('calendar.allDay')}</Text>
                  <Text
                    style={[styles.itemTitle, { color: isClosed(item) || isPassed(item) ? c.muted : c.text }, (isClosed(item) || isPassed(item)) && styles.struck]}
                    numberOfLines={1}>
                    {item.title}
                  </Text>
                  {item.repeats && <Ionicons name="repeat" size={14} color={c.muted} accessibilityLabel={t('repeat.repeats')} />}
                </Row>
              </Pressable>
            ))}
          </View>
        ) : (
          <Text style={[{ color: c.muted, fontSize: 14 }, c.pillStart]}>{t('calendar.nothingPlanned')}</Text>
        )}
      </Animated.View>
      </GestureDetector>

      {data && data.ongoingTasks.length > 0 && (
        <View style={{ gap: 6 }}>
          <Text style={[styles.dayTitle, { color: c.muted }, c.pillStart]}>{t('today.ongoing').toUpperCase()}</Text>
          <View style={styles.chips}>
            {data.ongoingTasks.map((t) => (
              <Pressable
                key={t.id}
                onPress={() => router.push({ pathname: '/task/[id]', params: { id: t.id } })}
                style={[styles.chip, { backgroundColor: c.accentSoft }]}>
                <Text style={{ color: c.accent }}>{t.title}</Text>
              </Pressable>
            ))}
          </View>
        </View>
      )}
    </Screen>
  )
}

function DayCell({
  day,
  items,
  isToday,
  isSelected,
  outside,
  tall,
  onPress,
  c,
}: {
  day: string
  items: CalendarItem[]
  isToday: boolean
  isSelected: boolean
  outside: boolean
  tall: boolean
  onPress: () => void
  c: Colors
}) {
  return (
    <Pressable
      onPress={onPress}
      style={[styles.cell, tall && styles.tallCell]}
      accessibilityRole="button"
      accessibilityState={{ selected: isSelected }}
      accessibilityLabel={`${day}${items.length ? `, ${t('calendar.items', { count: items.length })}` : ''}`}>
      <View
        // Border always present (only its colour changes): toggling it on Android can drop the rounding.
        style={[
          styles.dayNumber,
          { backgroundColor: isSelected ? c.accent : 'transparent', borderColor: isToday && !isSelected ? c.accent : 'transparent' },
        ]}>
        <Text
          style={{
            color: isSelected ? '#fff' : isToday ? c.accent : outside ? c.muted : c.text,
            fontWeight: isToday || isSelected ? '700' : '400',
            opacity: outside && !isSelected ? 0.5 : 1,
          }}>
          {Number(day.slice(8))}
        </Text>
      </View>
      <View style={styles.dots}>
        {items.slice(0, 3).map((item) => (
          <View
            key={item.id}
            style={[
              styles.dot,
              { backgroundColor: item.itemType === 'Appointment' ? c.appointment : c.task },
              (isClosed(item) || isPassed(item)) && { opacity: 0.35 },
            ]}
          />
        ))}
      </View>
    </Pressable>
  )
}

const styles = StyleSheet.create({
  calendar: { gap: 20 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  title: { flex: 1, fontSize: 22, fontWeight: '700' },
  todayButton: { borderWidth: 1, borderRadius: 999, paddingHorizontal: 12, paddingVertical: 4 },
  week: { flexDirection: 'row' },
  weekday: { width: `${100 / 7}%`, textAlign: 'center', fontSize: 12, fontWeight: '600', paddingBottom: 4 },
  grid: { flexDirection: 'row', flexWrap: 'wrap' },
  cell: { width: `${100 / 7}%`, height: 48, alignItems: 'center', paddingTop: 2 },
  tallCell: { height: 56 },
  dayNumber: { width: 34, height: 34, borderRadius: 17, borderWidth: 1.5, alignItems: 'center', justifyContent: 'center' },
  dots: { flexDirection: 'row', gap: 3, marginTop: 3, height: 6 },
  dot: { width: 5, height: 5, borderRadius: 3 },
  dayTitle: { fontSize: 13, fontWeight: '600' },
  list: { borderWidth: StyleSheet.hairlineWidth, borderRadius: 12, overflow: 'hidden' },
  time: { width: 64, fontVariant: ['tabular-nums'], fontSize: 14 },
  itemTitle: { flex: 1, fontSize: 16 },
  struck: { textDecorationLine: 'line-through' },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { borderRadius: 999, paddingHorizontal: 12, paddingVertical: 5 },
})
