package com.readest.native_bridge

import org.junit.Assert.assertEquals
import org.junit.Test
import java.util.TimeZone

class ReadingReminderTest {
    private val utc = TimeZone.getTimeZone("UTC")
    // 2026-12-31 20:00:00 UTC
    private val evening = 1798747200000L
    private val hour = 3_600_000L

    @Test
    fun ringsLaterTodayWhenTheTimeIsAhead() {
        assertEquals(evening + hour, ReadingReminder.nextTrigger(evening, 21, 0, utc))
    }

    @Test
    fun ringsTomorrowWhenTheTimeHasPassedOrIsNow() {
        assertEquals(evening + 23 * hour, ReadingReminder.nextTrigger(evening, 19, 0, utc))
        assertEquals(evening + 24 * hour, ReadingReminder.nextTrigger(evening, 20, 0, utc))
    }

    @Test
    fun writesTheDayOfThePhonesOwnTimeZone() {
        assertEquals("2026-12-31", ReadingReminder.dayKey(evening, utc))
        assertEquals("2027-01-01", ReadingReminder.dayKey(evening, TimeZone.getTimeZone("Asia/Kolkata")))
    }
}
