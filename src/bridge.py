"""
Bridge Forwarder
================
Provides backward-compatible import for src.bridge -> src.gui.bridge.
Strictly zero emojis.
"""

from src.gui.bridge import CoachSignalBridge, bridge

UIBridge = CoachSignalBridge

__all__ = ["CoachSignalBridge", "UIBridge", "bridge"]
