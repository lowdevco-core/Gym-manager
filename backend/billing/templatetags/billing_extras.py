from django import template

from core.services import rupees as _rupees

register = template.Library()


@register.filter
def rupees(paise):
    return _rupees(paise or 0)
