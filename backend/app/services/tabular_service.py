from __future__ import annotations

import csv
import math
from pathlib import Path
import re
from typing import Any
import unicodedata

import pandas as pd


def _normalize_col(name: str) -> str:
    text = unicodedata.normalize("NFKD", str(name))
    text = "".join(ch for ch in text if not unicodedata.combining(ch))
    text = re.sub(r"[^a-zA-Z0-9]+", "_", text.lower()).strip("_")
    return text


def _safe_number(value: Any, decimals: int = 4) -> int | float | None:
    if value is None:
        return None
    try:
        if pd.isna(value):
            return None
        num = float(value)
    except (TypeError, ValueError):
        return None
    if math.isnan(num) or math.isinf(num):
        return None
    if abs(num - round(num)) < 1e-9:
        return int(round(num))
    return round(num, decimals)


def _escape_md_cell(value: Any, max_len: int = 80) -> str:
    if value is None:
        return "-"
    try:
        if pd.isna(value):
            return "-"
    except (TypeError, ValueError):
        pass
    text = str(value).replace("\r", " ").replace("\n", " ").replace("|", "\\|").strip()
    if len(text) > max_len:
        text = text[: max_len - 3] + "..."
    return text if text else "-"


def _fmt_num(value: Any) -> str:
    num = _safe_number(value, decimals=2)
    if num is None:
        return "-"
    if isinstance(num, int):
        return f"{num:,}"
    return f"{num:,.2f}"


def _read_csv_robust(file_path: Path) -> pd.DataFrame:
    raw_bytes = file_path.read_bytes()
    decoded: str | None = None
    used_encoding = "utf-8"
    for enc in ("utf-8-sig", "utf-8", "latin-1", "cp1252"):
        try:
            decoded = raw_bytes.decode(enc)
            used_encoding = enc
            break
        except UnicodeDecodeError:
            continue
    if decoded is None:
        raise ValueError("No se pudo decodificar el archivo CSV con UTF-8 ni Latin-1.")

    sample = "\n".join(decoded.splitlines()[:25])
    sep = ","
    try:
        dialect = csv.Sniffer().sniff(sample, delimiters=",;\t|")
        sep = dialect.delimiter
    except csv.Error:
        counts = {d: sample.count(d) for d in (",", ";", "\t", "|")}
        best = max(counts, key=counts.get)
        if counts[best] > 0:
            sep = best

    return pd.read_csv(file_path, sep=sep, encoding=used_encoding, low_memory=False)


def _read_tabular_file(file_path: Path) -> tuple[pd.DataFrame, list[str], dict[str, int]]:
    ext = file_path.suffix.lower()
    if ext == ".csv":
        df = _read_csv_robust(file_path)
        return df, ["csv"], {"csv": int(len(df))}

    if ext == ".xlsx":
        excel = pd.ExcelFile(file_path, engine="openpyxl")
        sheet_names = list(excel.sheet_names)
        if not sheet_names:
            raise ValueError("El archivo Excel no contiene hojas.")

        sheet_row_counts: dict[str, int] = {}
        primary_df: pd.DataFrame | None = None
        for name in sheet_names:
            sheet_df = excel.parse(sheet_name=name)
            sheet_df = sheet_df.dropna(how="all")
            sheet_row_counts[name] = int(len(sheet_df))
            if primary_df is None and not sheet_df.empty:
                primary_df = sheet_df

        if primary_df is None:
            primary_df = excel.parse(sheet_name=sheet_names[0])
        return primary_df, sheet_names, sheet_row_counts

    raise ValueError(f"Formato tabular no soportado: {ext}")


def _find_matching_column(
    columns: list[str],
    keywords: tuple[str, ...],
    allowed_set: set[str] | None = None,
    excluded: set[str] | None = None,
) -> str | None:
    excluded = excluded or set()
    candidates = [c for c in columns if c not in excluded and (allowed_set is None or c in allowed_set)]
    normalized = {c: _normalize_col(c) for c in candidates}

    # Prioridad 1: coincidencia exacta
    for kw in keywords:
        for col, norm in normalized.items():
            if norm == kw:
                return col

    # Prioridad 2: palabra completa o subcadena
    for kw in keywords:
        for col, norm in normalized.items():
            tokens = set(norm.split("_"))
            if kw in tokens or kw in norm:
                return col
    return None


def _build_md_table(headers: list[str], rows: list[list[Any]]) -> str:
    if not headers or not rows:
        return "_Sin registros disponibles._"
    head_line = "| " + " | ".join(_escape_md_cell(h) for h in headers) + " |"
    sep_line = "| " + " | ".join("---" for _ in headers) + " |"
    body_lines = [
        "| " + " | ".join(_escape_md_cell(cell) for cell in row) + " |"
        for row in rows
    ]
    return "\n".join([head_line, sep_line, *body_lines])


def analyze_tabular_file(file_path: Path, original_name: str) -> tuple[str, dict[str, Any]]:
    """
    Analiza un archivo CSV o XLSX usando Pandas para generar estadisticas exactas
    y un documento Markdown verificable que evita alucinaciones matematicas en el LLM.
    """
    df, sheet_names, sheet_row_counts = _read_tabular_file(file_path)
    df = df.dropna(how="all").copy()
    df.columns = [str(c).strip() if str(c).strip() else f"columna_{idx + 1}" for idx, c in enumerate(df.columns)]

    total_rows = int(len(df))
    columns = list(df.columns)
    if total_rows == 0 or not columns:
        raise ValueError("El archivo tabular esta vacio o no tiene columnas validas.")

    # Intentar convertir columnas de texto numerico (ej. con comas de miles o simbolos de moneda)
    numeric_cols: list[str] = []
    for col in columns:
        if pd.api.types.is_bool_dtype(df[col]):
            continue
        if pd.api.types.is_numeric_dtype(df[col]):
            numeric_cols.append(col)
            continue
        if pd.api.types.is_object_dtype(df[col]) or pd.api.types.is_string_dtype(df[col]):
            sample_non_null = df[col].dropna().astype(str).str.strip()
            if sample_non_null.empty:
                continue
            cleaned = sample_non_null.str.replace(r"[\$\s,]", "", regex=True)
            converted = pd.to_numeric(cleaned, errors="coerce")
            if converted.notna().mean() >= 0.85:
                full_cleaned = df[col].astype(str).str.strip().str.replace(r"[\$\s,]", "", regex=True)
                df[col] = pd.to_numeric(full_cleaned, errors="coerce")
                numeric_cols.append(col)

    numeric_set = set(numeric_cols)
    categorical_cols = [c for c in columns if c not in numeric_set]

    # 1. Estadisticas numericas exactas
    numeric_stats: dict[str, dict[str, Any]] = {}
    for col in numeric_cols:
        series = pd.to_numeric(df[col], errors="coerce")
        valid = series.dropna()
        if valid.empty:
            continue
        numeric_stats[col] = {
            "count": int(valid.count()),
            "sum": _safe_number(valid.sum(), decimals=2),
            "mean": _safe_number(valid.mean(), decimals=4),
            "median": _safe_number(valid.median(), decimals=4),
            "min": _safe_number(valid.min(), decimals=4),
            "max": _safe_number(valid.max(), decimals=4),
            "std": _safe_number(valid.std(ddof=1), decimals=4) if len(valid) > 1 else 0,
            "p25": _safe_number(valid.quantile(0.25), decimals=4),
            "p75": _safe_number(valid.quantile(0.75), decimals=4),
            "nulls": int(series.isna().sum()),
        }

    # 2. Deteccion de dominio inventarios / demanda
    product_col = _find_matching_column(
        columns,
        ("producto", "product", "item", "articulo", "nombre_producto", "descripcion", "nombre", "sku", "codigo", "referencia"),
        allowed_set=set(categorical_cols) if categorical_cols else None,
    )
    if product_col is None and categorical_cols:
        # Elegir la primera columna categorica con cardinalidad util
        for c in categorical_cols:
            nunique = int(df[c].nunique(dropna=True))
            if 1 < nunique <= max(total_rows, 2):
                product_col = c
                break

    stock_col = _find_matching_column(
        columns,
        ("stock", "stock_actual", "inventario", "existencia", "existencias", "saldo", "disponible", "on_hand", "unidades_stock"),
        allowed_set=numeric_set,
    )
    demand_col = _find_matching_column(
        columns,
        ("demanda", "ventas", "venta", "unidades_vendidas", "sales", "demand", "consumo", "salidas", "cantidad_vendida", "cantidad"),
        allowed_set=numeric_set,
        excluded={stock_col} if stock_col else set(),
    )
    price_col = _find_matching_column(
        columns,
        ("precio_unitario", "precio", "price", "costo_unitario", "costo", "cost", "valor_unitario"),
        allowed_set=numeric_set,
        excluded={c for c in (stock_col, demand_col) if c},
    )
    revenue_col = _find_matching_column(
        columns,
        ("ingresos", "ingreso", "revenue", "ventas_totales", "valor_total", "monto", "total", "subtotal"),
        allowed_set=numeric_set,
        excluded={c for c in (stock_col, demand_col, price_col) if c},
    )

    inventory_kpis: dict[str, Any] = {}
    top_items: list[dict[str, Any]] = []
    stockout_items: list[str] = []
    low_coverage_items: list[dict[str, Any]] = []

    if product_col and (demand_col or stock_col or revenue_col):
        agg_spec: dict[str, Any] = {}
        if demand_col:
            agg_spec[demand_col] = "sum"
        if stock_col:
            agg_spec[stock_col] = "sum"
        if revenue_col:
            agg_spec[revenue_col] = "sum"
        if price_col:
            agg_spec[price_col] = "mean"

        grouped = df.groupby(product_col, dropna=True).agg(agg_spec).reset_index()

        if stock_col and demand_col:
            grouped["_rotacion"] = grouped.apply(
                lambda r: (r[demand_col] / r[stock_col]) if (pd.notna(r[stock_col]) and float(r[stock_col]) > 0) else None,
                axis=1,
            )
            grouped["_cobertura"] = grouped.apply(
                lambda r: (r[stock_col] / r[demand_col]) if (pd.notna(r[demand_col]) and float(r[demand_col]) > 0) else None,
                axis=1,
            )
        if stock_col and price_col:
            grouped["_valor_inventario"] = grouped[stock_col] * grouped[price_col]

        rank_col = revenue_col or demand_col or stock_col
        grouped_sorted = grouped.sort_values(by=rank_col, ascending=False, na_position="last")
        total_rank_metric = float(grouped_sorted[rank_col].sum()) if rank_col else 0.0

        for _, row in grouped_sorted.head(15).iterrows():
            item: dict[str, Any] = {product_col: str(row[product_col])}
            if demand_col:
                item[demand_col] = _safe_number(row[demand_col], decimals=2)
            if stock_col:
                item[stock_col] = _safe_number(row[stock_col], decimals=2)
            if revenue_col:
                item[revenue_col] = _safe_number(row[revenue_col], decimals=2)
            if price_col:
                item[price_col] = _safe_number(row[price_col], decimals=2)
            if "_rotacion" in grouped_sorted.columns:
                item["rotacion"] = _safe_number(row["_rotacion"], decimals=3)
            if "_cobertura" in grouped_sorted.columns:
                item["cobertura"] = _safe_number(row["_cobertura"], decimals=2)
            if "_valor_inventario" in grouped_sorted.columns:
                item["valor_inventario"] = _safe_number(row["_valor_inventario"], decimals=2)
            if total_rank_metric > 0 and pd.notna(row[rank_col]):
                item["participacion_pct"] = _safe_number((float(row[rank_col]) / total_rank_metric) * 100.0, decimals=2)
            top_items.append(item)

        inventory_kpis["columna_entidad"] = product_col
        inventory_kpis["entidades_unicas"] = int(len(grouped))
        if stock_col:
            stock_total = float(grouped[stock_col].sum())
            inventory_kpis["stock_total"] = _safe_number(stock_total, decimals=2)
            zero_stock = grouped[grouped[stock_col].fillna(0) <= 0]
            stockout_items = [str(v) for v in zero_stock[product_col].head(20).tolist()]
            inventory_kpis["productos_sin_stock"] = int(len(zero_stock))
        if demand_col:
            demand_total = float(grouped[demand_col].sum())
            inventory_kpis["demanda_ventas_total"] = _safe_number(demand_total, decimals=2)
            if stock_col and float(grouped[stock_col].sum()) > 0:
                inventory_kpis["rotacion_global"] = _safe_number(
                    demand_total / float(grouped[stock_col].sum()), decimals=3
                )
        if revenue_col:
            inventory_kpis["ingresos_totales"] = _safe_number(grouped[revenue_col].sum(), decimals=2)
        if "_valor_inventario" in grouped.columns:
            inventory_kpis["valor_inventario_total"] = _safe_number(grouped["_valor_inventario"].sum(), decimals=2)

        if "_cobertura" in grouped.columns and stock_col:
            low_cov = grouped[(grouped[stock_col] > 0) & (grouped["_cobertura"].notna()) & (grouped["_cobertura"] < 1.0)]
            low_cov = low_cov.sort_values(by="_cobertura", ascending=True).head(10)
            for _, row in low_cov.iterrows():
                low_coverage_items.append(
                    {
                        product_col: str(row[product_col]),
                        stock_col: _safe_number(row[stock_col], decimals=2),
                        demand_col: _safe_number(row[demand_col], decimals=2),
                        "cobertura": _safe_number(row["_cobertura"], decimals=2),
                    }
                )
    elif product_col and numeric_cols:
        main_num = numeric_cols[0]
        grouped = (
            df.groupby(product_col, dropna=True)[main_num]
            .agg(["count", "sum", "mean"])
            .reset_index()
            .sort_values(by="sum", ascending=False)
        )
        total_sum = float(grouped["sum"].sum())
        for _, row in grouped.head(15).iterrows():
            entry: dict[str, Any] = {
                product_col: str(row[product_col]),
                "conteo": int(row["count"]),
                f"suma_{main_num}": _safe_number(row["sum"], decimals=2),
                f"media_{main_num}": _safe_number(row["mean"], decimals=2),
            }
            if total_sum > 0:
                entry["participacion_pct"] = _safe_number((float(row["sum"]) / total_sum) * 100.0, decimals=2)
            top_items.append(entry)
    elif numeric_cols:
        main_num = numeric_cols[0]
        top_df = df.sort_values(by=main_num, ascending=False).head(10)
        for _, row in top_df.iterrows():
            top_items.append({col: _safe_number(row[col], 2) if col in numeric_set else str(row[col]) for col in columns[:6]})

    # 3. Calidad de datos (valores nulos por columna)
    missing_by_col = {col: int(df[col].isna().sum()) for col in columns if int(df[col].isna().sum()) > 0}
    total_missing = int(sum(missing_by_col.values()))

    # 4. Construir JSON estructurado exacto (compatible con PreviewModal.jsx y LLM)
    summary: dict[str, Any] = {
        "rows": total_rows,
        "columns": columns,
        "numeric_stats": numeric_stats,
        "top_items": top_items,
    }
    if inventory_kpis:
        summary["inventory_kpis"] = inventory_kpis
    if len(sheet_names) > 1 or file_path.suffix.lower() == ".xlsx":
        summary["sheet_rows"] = sheet_row_counts
    if missing_by_col:
        summary["missing_values"] = missing_by_col
    if stockout_items:
        summary["stockout_items"] = stockout_items
    if low_coverage_items:
        summary["low_coverage_items"] = low_coverage_items

    # 5. Construir Markdown rico y verificable
    md_parts: list[str] = [
        f"# Analisis Tabular Verificado: {original_name}",
        "",
        "## 1. Resumen General",
        f"- **Registros analizados:** {total_rows:,}",
        f"- **Total de columnas:** {len(columns)}",
        f"- **Columnas numericas:** {', '.join(numeric_cols) if numeric_cols else 'Ninguna'}",
        f"- **Columnas categoricas/texto:** {', '.join(categorical_cols) if categorical_cols else 'Ninguna'}",
        f"- **Valores faltantes totales:** {total_missing:,}",
    ]
    if len(sheet_names) > 1:
        sheets_str = ", ".join(f"{name} ({cnt:,} filas)" for name, cnt in sheet_row_counts.items())
        md_parts.append(f"- **Hojas del libro Excel:** {sheets_str} (analisis principal sobre la primera hoja no vacia)")
    md_parts.append("")

    if inventory_kpis:
        md_parts.append("## 2. Indicadores de Inventario y Demanda")
        kpi_rows = [[k.replace("_", " ").capitalize(), _fmt_num(v) if isinstance(v, (int, float)) else str(v)] for k, v in inventory_kpis.items()]
        md_parts.append(_build_md_table(["Indicador", "Valor Exacto"], kpi_rows))
        md_parts.append("")

    if numeric_stats:
        sec_num = "3" if inventory_kpis else "2"
        md_parts.append(f"## {sec_num}. Estadisticas Numericas Exactas")
        stat_headers = ["Columna", "Conteo", "Suma", "Media", "Mediana", "Minimo", "Maximo", "Desv. Est.", "Nulos"]
        stat_rows = [
            [
                col,
                _fmt_num(st["count"]),
                _fmt_num(st["sum"]),
                _fmt_num(st["mean"]),
                _fmt_num(st["median"]),
                _fmt_num(st["min"]),
                _fmt_num(st["max"]),
                _fmt_num(st["std"]),
                _fmt_num(st["nulls"]),
            ]
            for col, st in numeric_stats.items()
        ]
        md_parts.append(_build_md_table(stat_headers, stat_rows))
        md_parts.append("")

    if top_items:
        sec_top = "4" if inventory_kpis else "3"
        md_parts.append(f"## {sec_top}. Top Elementos Destacados")
        top_headers = list(top_items[0].keys())
        top_rows = [
            [_fmt_num(item.get(h)) if isinstance(item.get(h), (int, float)) else item.get(h, "-") for h in top_headers]
            for item in top_items
        ]
        md_parts.append(_build_md_table([h.replace("_", " ").capitalize() for h in top_headers], top_rows))
        md_parts.append("")

    if stockout_items or low_coverage_items or missing_by_col:
        md_parts.append("## Alertas de Stock y Calidad de Datos")
        if stockout_items:
            md_parts.append(f"- **Productos en quiebre de stock (stock <= 0):** {', '.join(stockout_items)}")
        if low_coverage_items:
            md_parts.append("- **Productos con cobertura critica (< 1 periodo):**")
            lc_headers = list(low_coverage_items[0].keys())
            lc_rows = [[item.get(h, "-") for h in lc_headers] for item in low_coverage_items]
            md_parts.append(_build_md_table([h.replace("_", " ").capitalize() for h in lc_headers], lc_rows))
        if missing_by_col:
            miss_str = ", ".join(f"{k}: {v}" for k, v in missing_by_col.items())
            md_parts.append(f"- **Valores faltantes por columna:** {miss_str}")
        md_parts.append("")

    md_parts.append("## Muestra de Registros (Primeras 20 Filas)")
    preview_cols = columns[:12]
    sample_rows = [
        [row[c] for c in preview_cols]
        for _, row in df[preview_cols].head(20).iterrows()
    ]
    md_parts.append(_build_md_table(preview_cols, sample_rows))
    md_parts.append("")
    md_parts.append(
        "> Nota de verificacion: Todas las cifras, sumas, promedios, rotaciones y rankings de este resumen fueron calculados exactamente con Pandas sobre los datos originales."
    )

    markdown_text = "\n".join(md_parts).strip() + "\n"
    return markdown_text, summary
