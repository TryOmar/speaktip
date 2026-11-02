"""
GUI Views Package
=================
Exports the 4 primary views of the Voice Coach application.
"""

from src.gui.views.analytics_view import AnalyticsView
from src.gui.views.dashboard_view import DashboardView
from src.gui.views.journal_view import JournalView
from src.gui.views.settings_view import SettingsView

__all__ = [
    "AnalyticsView",
    "DashboardView",
    "JournalView",
    "SettingsView",
]
