"""
GUI Views Package
=================
Exports the primary views of the Voice Coach application.
"""

from src.gui.views.ai_analytics_view import AIAnalyticsView, AIRequestsInspectorView
from src.gui.views.analytics_view import AnalyticsView
from src.gui.views.dashboard_view import DashboardView
from src.gui.views.journal_view import JournalView
from src.gui.views.plain_stream_view import PlainStreamView
from src.gui.views.settings_view import SettingsView

__all__ = [
    "AIAnalyticsView",
    "AIRequestsInspectorView",
    "AnalyticsView",
    "DashboardView",
    "JournalView",
    "PlainStreamView",
    "SettingsView",
]
