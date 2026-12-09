from frappe.model.document import Document


class CNCOrderOperationalSettings(Document):
    """One saved operational-settings copy for a cutting order.

    Sheet geometry, toolpaths, stops, and NC files stay on the sheet.
    """
