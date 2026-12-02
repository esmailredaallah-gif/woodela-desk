CREATE TRIGGER store_design_validate_checkout AFTER UPDATE OF release ON store_design
WHEN NEW.release != OLD.release AND (
  json_extract(NEW.published,'$.shippingFee') IS NOT json_extract(OLD.published,'$.shippingFee') OR
  json_extract(NEW.published,'$.freeShippingFrom') IS NOT json_extract(OLD.published,'$.freeShippingFrom') OR
  json_extract(NEW.published,'$.coupon') IS NOT json_extract(OLD.published,'$.coupon')
)
BEGIN
  UPDATE storefront_catalog_revision SET revision=revision+1 WHERE singleton=1;
END;
