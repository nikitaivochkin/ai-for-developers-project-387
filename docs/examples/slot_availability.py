"""Проверка пересечений внутри одного рабочего дня по Москве."""

from datetime import time


def is_free(start: time, end: time, meetings: list[tuple[time, time]]) -> bool:
    """Свободен ли выбранный слот в общем расписании владельца?"""
    return all(
        end <= meeting_start or start >= meeting_end
        for meeting_start, meeting_end in meetings
    )


if __name__ == "__main__":
    schedule = [(time(10), time(10, 30))]
    assert is_free(time(9, 15), time(10), schedule)
    assert not is_free(time(9, 45), time(10, 30), schedule)
    assert is_free(time(10, 30), time(11, 15), schedule)
    print("Проверены оба смежных слота и одно пересечение.")
