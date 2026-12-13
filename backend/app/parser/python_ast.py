from dataclasses import dataclass
from pathlib import Path
import tree_sitter_python as tspython
from tree_sitter import Language, Parser

PY_LANGUAGE = Language(tspython.language())


@dataclass
class ExtractedSymbol:
    kind: str
    name: str
    start_line: int
    end_line: int


@dataclass
class ExtractedImport:
    module: str
    imported_names: list[str]
    line: int


def parse_python_file(file_path: Path):
    source_bytes = file_path.read_bytes()
    parser = Parser(PY_LANGUAGE)
    tree = parser.parse(source_bytes)
    symbols = []
    imports = []

    def walk(node):
        start_line = node.start_point.row + 1
        end_line = node.end_point.row + 1
        if node.type == "class_definition":
            name_node = node.child_by_field_name("name")
            if name_node:
                symbols.append(ExtractedSymbol("class", name_node.text.decode("utf-8"), start_line, end_line))
        elif node.type == "function_definition":
            name_node = node.child_by_field_name("name")
            if name_node:
                symbols.append(ExtractedSymbol("function", name_node.text.decode("utf-8"), start_line, end_line))
        elif node.type == "import_statement":
            for child in node.children:
                if child.type == "dotted_name":
                    imports.append(ExtractedImport(child.text.decode("utf-8"), [], start_line))
        elif node.type == "import_from_statement":
            mod_node = node.child_by_field_name("module_name")
            module_name = mod_node.text.decode("utf-8") if mod_node else ""
            names = []
            for child in node.children:
                if child.type == "dotted_name" and child is not mod_node:
                    names.append(child.text.decode("utf-8"))
                elif child.type == "aliased_import":
                    orig = child.child_by_field_name("name")
                    if orig:
                        names.append(orig.text.decode("utf-8"))
            imports.append(ExtractedImport(module_name, names, start_line))
        for child in node.children:
            walk(child)

    walk(tree.root_node)
    return symbols, imports


if __name__ == "__main__":
    sample = Path(__file__).resolve().parents[2] / "tests" / "sample_service.py"
    found_symbols, found_imports = parse_python_file(sample)
    print("SYMBOLS:", found_symbols)
    print("IMPORTS:", found_imports)
