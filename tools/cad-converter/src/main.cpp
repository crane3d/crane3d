#include <fstream>
#include <iostream>
#include <string>

#ifdef CRANE_HAS_OCCT
#include <BRepTools.hxx>
#include <IGESControl_Reader.hxx>
#include <IGESControl_Writer.hxx>
#include <STEPControl_Reader.hxx>
#include <STEPControl_Writer.hxx>
#include <TopoDS_Shape.hxx>
#endif

namespace {

std::string EscapeJson(const std::string& s) {
    std::string out;
    out.reserve(s.size());
    for (char c : s) {
        if (c == '"') out += "\\\"";
        else if (c == '\\') out += "\\\\";
        else if (c == '\n') out += "\\n";
        else out += c;
    }
    return out;
}

void PrintError(const std::string& msg) {
    std::cout << "{\"ok\":false,\"error\":\"" << EscapeJson(msg) << "\"}\n";
}

void PrintOk(int entities) {
    std::cout << "{\"ok\":true,\"entities\":" << entities << "}\n";
}

bool HasExtension(const std::string& path, const std::string& ext) {
    if (path.size() < ext.size()) return false;
    std::string tail = path.substr(path.size() - ext.size());
    for (char& c : tail) c = static_cast<char>(std::tolower(static_cast<unsigned char>(c)));
    return tail == ext;
}

}  // namespace

int main(int argc, char** argv) {
    std::string inPath;
    std::string outPath;
    std::string format;

    for (int i = 1; i < argc; ++i) {
        std::string arg = argv[i];
        if (arg == "--in" && i + 1 < argc) inPath = argv[++i];
        else if (arg == "--out" && i + 1 < argc) outPath = argv[++i];
        else if (arg == "--format" && i + 1 < argc) format = argv[++i];
    }

    if (inPath.empty() || outPath.empty() || format.empty()) {
        PrintError("Usage: crane-cad-converter --in <input_path> --out <output_path> --format smb|step|iges");
        return 1;
    }

    if (format != "smb" && format != "step" && format != "iges") {
        PrintError("Unsupported format: " + format + " (expected smb, step, or iges)");
        return 1;
    }

    std::ifstream inCheck(inPath, std::ios::binary);
    if (!inCheck.is_open()) {
        PrintError("Input file not found: " + inPath);
        return 1;
    }

    // Direct SMB-to-SMB copy passthrough
    if (HasExtension(inPath, ".smb") && format == "smb") {
        std::ofstream out(outPath, std::ios::binary);
        if (!out.is_open()) {
            PrintError("Failed to open output file: " + outPath);
            return 1;
        }
        out << inCheck.rdbuf();
        PrintOk(1);
        return 0;
    }

#ifdef CRANE_HAS_OCCT
    if (HasExtension(inPath, ".stp") || HasExtension(inPath, ".step")) {
        STEPControl_Reader reader;
        if (reader.ReadFile(inPath.c_str()) != IFSelect_RetDone) {
            PrintError("OCCT failed to read STEP file: " + inPath);
            return 1;
        }
        reader.TransferRoots();
        TopoDS_Shape shape = reader.OneShape();
        if (shape.IsNull()) {
            PrintError("STEP file contains no transferable shapes");
            return 1;
        }
        if (format == "step") {
            STEPControl_Writer writer;
            writer.Transfer(shape, STEPControl_AsIs);
            if (writer.Write(outPath.c_str()) != IFSelect_RetDone) {
                PrintError("OCCT failed to write STEP file");
                return 1;
            }
            PrintOk(1);
            return 0;
        }
        if (format == "iges") {
            IGESControl_Writer writer;
            writer.AddShape(shape);
            if (!writer.Write(outPath.c_str())) {
                PrintError("OCCT failed to write IGES file");
                return 1;
            }
            PrintOk(1);
            return 0;
        }
        if (!BRepTools::Write(shape, outPath.c_str())) {
            PrintError("OCCT failed to write BRep output");
            return 1;
        }
        PrintOk(1);
        return 0;
    }
    PrintError("Conversion pair requires OCCT_BREP_IMPORT/EXPORT bridge");
    return 1;
#else
    PrintError("OpenCASCADE (OCCT) is not installed on this host; STEP/IGES conversion requires building tools/cad-converter with OpenCASCADE");
    return 1;
#endif
}
