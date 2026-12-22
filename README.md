# Skatis
Skatis ist eine Webapp, unterteilt in Backend- und Frontendkomponente. :D :D :D :D :D

## Grundidee
* Es können Turniere verwaltet werden
  * Beim Erstellen setzt der Nutzer Turniername, Adminpasswort und normales Passwort – die beiden Passwörter müssen sich unterscheiden, sonst wäre jedes Mitglied Admin
  * Beim Erstellen werden die Spieltage gewählt – auf Knopfdruck optional gleich mit einer Uhrzeit (von–bis, 24-Stunden-Format) je Spieltag. Es darf auch kein Spieltag ausgewählt werden; dann ist das Turnier für neue Listen geschlossen, bestehende Listen kann der Admin weiterhin korrigieren.
  * Turniere beinhalten Listen, in die Spiele eingetragen werden (bzw. worden sind)
  * Es werden zwei Passwörter zur Verwaltung benötigt
    * Das Adminpasswort: Nutzer kann im Nachhinein Listen modifizieren, ggf. korrigieren und löschen - und außerdem Listen für die Vergangenheit erstellen. Nutzer kann Zeitraum in der Woche setzen/ändern in der andere Nutzer Listen erstellen und abgeben können - und dabei je Spieltag optional eine Uhrzeit (von bis) festlegen. Nutzer kann Tisch, Serie und Kürzel einer Liste korrigieren, falls sich ein Mitglied vertan hat, Spieler aus der Rangliste aus- oder einblenden, Gruppen mit Rang verwalten und die offizielle oder mathematisch korrekte Gegenspielpunkt-Variante wählen. Nutzer kann das normale Passwort neu setzen.
    * Das Normale Passwort: Nutzer kann Liste erstellen, Spiele in diese Liste eintragen, eigene Fehler darin korrigieren oder das Spiel löschen und diese Liste am Ende abgeben
  * Nutzer mit normalem Passwort können nur an Spieltagen Listen dieses Tages erstellen, editieren und abgeben; bis zum Abgeben können sie Spiele korrigieren und nur das letzte Spiel einer Liste löschen. Eine leere, noch offene Liste des heutigen Tages dürfen sie selbst löschen. Nach dem Abgeben bleibt die Liste nur für Admins änderbar.
  * Admins können Spiele jederzeit ändern und löschen - auch nachdem die Liste geschlossen wurde.
  * Ist für einen Spieltag eine Uhrzeit (von bis) gesetzt: vor der Von-Zeit können Mitglieder keine Liste anlegen; sobald die Bis-Zeit vorbei ist, gelten alle Listen des Tages als abgegeben (sie zählen für die Rangliste und sind für Mitglieder gesperrt, Admins können weiter korrigieren).
  * Listen können nur für Spieler geführt werden, die dem Turnier zugefügt wurden. Ein Serienkürzel A/B/C wird beim Anlegen gewählt und nur angezeigt, wenn Datum, Serie und Tischnummer mehrfach vorkommen.
  * Ein Spieler kann höchstens einer Gruppe zugeordnet sein. Die gruppierte Rangliste sortiert zuerst nach Gruppenrang, dann nach Spielerwert; neben dem Namen steht der Gruppenname. Unzugeordnete Spieler stehen am Ende. Frühere Ranglistenstände lassen sich je Spieltag auswählen. Die Rangliste startet mit der Sortierung „Alle Spieler mit Gruppen“.
  * Die Statistik-Seite wertet das gesamte Turnier unabhängig von den Spielern aus: Anzahl aller Runden und Alleinspiele, die Anteile gewonnen/verloren/eingepasst/Zeit ausgelaufen (zusammen 100 %), die Spielarten als Kuchendiagramm, die Gewinnquote je Spielart sowie die Verteilung und Gewinnquote von Hand/Offen und Schneider Ang./Schwarz Ang./Schneider/Schwarz je Spielart. Die Tabelle der angesagten und gespielten Gewinnstufen lässt Nullspiele aus, weil sie diese Stufen nicht kennt.
  * Spiele können nur für Spieler geführt werden, die Teil der Liste sind.
  * Aus der Rangliste lassen sich Spielerkarten als PDF herunterladen – 16 Kärtchen im Querformat je A4-Querseite zum Ausschneiden, jeweils mit Name, Platz und Gruppe der Sortierung „Alle Spieler mit Gruppen“, dem Spielschnitt, der Anzahl der Spiele, dem Serienschnitt (Ø Punkte je 36 Spiele), einem leeren Feld „Spielschnitt Serie 1“ und zwei Kästchen für die Tischnummern der Serien 1 und 2. Das PDF entsteht im Browser, heißt `Skatis_Spielerkarten_<Turniername>_<Datum>.pdf` und geht bei mehr als 16 Spielern auf der nächsten Seite weiter.
  * Zusätzlich lässt sich die vollständige aktuelle Rangliste als Tabellen-PDF herunterladen – immer in der Sortierung „Alle Spieler mit Gruppen“ und mit denselben Spalten wie die Desktop-Rangliste. Bei mehr Spielern als auf eine Seite passen, wird die Tabelle fortgesetzt. Danach folgen eigene Seiten mit den Turnierstatistiken.
  * Auf dem Handy heißt der erste Reiter „Listen“; der Knopf „Neue Liste“ erscheint nur dort. In den anderen Reitern wird er ausgeblendet.
  * Das Spielprotokoll startet mit der klassischen Darstellung. Ein Hinweis erklärt, dass Klassisch und Modern nur zwei Darstellungen derselben Wertung sind.
  * Ein zweiter Schalter wählt die Oberfläche zum Eintragen und Bearbeiten: „Normal“ führt in Schritten durch das Spiel, „Schnell“ zeigt alles auf einer Seite und trägt mit Enter ein. „Schnell“ gibt nichts vor und sagt, was noch fehlt. Die Wahl merkt sich der Browser; gespeichert wird in beiden Fällen dasselbe.
  * Beim Eintragen eines Spiels steht in der Kopfzeile jedes Schritts zentriert, wer die erste Karte legt.
  * Schneider Ang. setzt automatisch Schneider, Schwarz Ang. setzt automatisch Schwarz. Das Frontend verhindert das Abwählen der vorgegebenen gespielten Stufe; das Backend lehnt widersprüchliche Spiele ab.
  * Im Admin-Bereich lassen sich der Turniername ändern und das Mitglieds-Passwort über ein eigenes kleines Fenster neu setzen. Leere Spielzeitfelder bedeuten ausdrücklich keine zeitliche Einschränkung.
  * Gruppen können umbenannt werden. Das Protokoll zeigt Gruppenwechsel als „Spieler: Gruppe A → Gruppe B“ und Spieländerungen als „vorher → nachher“.
  * „Unbekannte Listen“: Aktiviert der Admin die Funktion in „Turnier verwalten“ (standardmäßig aus), kann er für Ergebnisse ohne Einzelspiele je Eintrag genau einem Spieler Punkte (auch negativ) und Spiele gutschreiben, mit Datum und optionaler Notiz. Die Einträge zählen in Rangliste, Verlauf und PDFs, aber nicht in den Spielstatistiken. Beim Ausschalten bleiben sie gespeichert, zählen aber nicht mehr.
  * Admins dürfen bestehende Listen und Spiele auch an Tagen bearbeiten, die kein konfigurierter Turniertag sind; das Anlegen neuer Listen bleibt weiterhin auf Turniertage beschränkt.
  * Jeder Tag, an dem mindestens eine Liste existiert, erscheint in der Aufschlüsselung „Nach Zeitraum“ der Spielerstatistiken – auch wenn für ihn noch kein gewertetes Ergebnis vorliegt.
  * Die Zurück-Taste des Browsers bleibt in der App: von einer Liste zur Übersicht, von der Spieler-Seite zur Rangliste, und offene Dialoge schließen sich damit – aus der Website heraus führt sie nicht mehr. Nach einem Neuladen steht die zuletzt geöffnete Liste wieder da.

## Logik
* Wenn man über das normale Passwort in einem Turnier ist, kann man eine Liste erstellen. Eine Liste besteht aus 3,4 oder 5 Personen. Diese Spieler stehen in einer festen Reihenfolge auf der Liste. Spieler 1 ist der Geber in Runde 1. Danach Spieler 2 usw. Wenn alle Spieler einmal gegeben haben gibt wieder Spieler 1 und es geht von vorne los.
Wenn man eine Liste erstellt hat kann man Spiele eintragen. Ein Spiel einzutragen läuft folgendermaßen ab. 
1. Alleinspieler, Eingepasst oder Zeit ausgelaufen auswählen. „Zeit ausgelaufen“ wirkt genau wie Eingepasst (kein Alleinspieler, keine Punkte, der Geber wechselt), heißt nur anders und wird in Protokoll und Statistik getrennt gezählt.
   zu beachten: Bei 4 Spielern kann der Geber nicht ausgewählt werden. Bei 5 Spielern kann der Spieler vor und der Spieler nach dem Geber nicht ausgewählt werden. Wenn Eingepasst oder Zeit ausgelaufen ausgewählt wird sind wir hier bereits fertig die nächsten Schritte brauchen wir dann nicht.
2. Spieltyp auswählen. (Karo, Herz, Pik, Kreuz, Grand, Null) (genau eins von diesen 6)
im gleichen Schritt können noch Gewinnstufen ausgewählt werden. (Hand, Schneider Ang., Schwarz Ang., Offen)(Es können beliebig viele Angeklickt werden, sie müssen aber die nachfolgenden Regeln beachten) Zu beachten: 1.Fall (Spieltyp welcher nicht Null ist wurde ausgewählt. Offen darf nur ausgewählt werden wenn Schwarz Ang. ausgewählt worden ist.  Schwarz Ang. darf nur ausgewählt werden wenn Schneider Ang. ausgewählt worden ist.  Schneider Ang. darf nur ausgewählt werden wenn Hand ausgewählt worden ist.) 2.Fall (Spieltyp Null wurde ausgewählt. Schneider Ang. und Schwarz Ang. darf man nicht auswählen)
3. Spitzen auswählen (Dieser Schritt wird übersprungen wenn der Spieltyp Null ist). Eine Spitze ist entweder "Mit" oder "Ohne" eins davon muss also ausgewählt werden. Dann muss man eine Zahl (Spitze) zwischen 1 und 4 auswählen bei Spieltyp Grand. Eine Zahl (Spitze) zwischen 1 und 11 bei Karo, Herz, Pik, Kreuz. Groß über den Spitzen steht, wer die erste Karte legt: die erste Person nach dem Geber, die mitspielt. Das berechnet das Backend aus Sitzreihenfolge und Aussetzen-Regel.
4. Spielergebnis eintragen. (Schneider,Schwarz) kann man nicht auswählen wenn der Spieltyp Null ist. Schwarz kann nur ausgewählt werden wenn Schneider ausgewählt worden ist. Dann muss man noch "Gewonnen" oder "Verloren" auswählen.

Wie berechnet man den Spielwert?

*  die Nullspiele haben feste Spielwerte:
   * Null 23
   * Null Hand 35
   * Null Offen 46
   * Null Hand Offen 59

* Die anderen Spielwerte berechnet man so: (Spitze+Anzahl_Gewinnstufen+1)*Grundwert.
  Anzahl_Gewinnstufen ist die Anzahl der ausgewählen Gewinnstufen(Hand, Schneider Ang, Schwarz Ang., Offen, Schneider, Schwarz)
  Grundwerte
  * Karo 9
  * Herz 10
  * Pik 11
  * Kreuz 12
  * Grand 24
 
  Wie berechnet man den Spielwert?

*  die Nullspiele haben feste Spielwerte:
   * Null 23
   * Null Hand 35
   * Null Offen 46
   * Null Hand Offen 59

* Die anderen Spielwerte berechnet man so: (Spitze+Anzahl_Gewinnstufen+1)*Grundwert.
  Anzahl_Gewinnstufen ist die Anzahl der ausgewählen Gewinnstufen(Hand, Schneider Ang, Schwarz Ang., Offen, Schneider, Schwarz)
  Grundwerte
  * Karo 9
  * Herz 10
  * Pik 11
  * Kreuz 12
  * Grand 24

Wenn der Spieler der Alleinspieler ist gewinnt. Bekommt der den Spielwert gutgeschrieben. Wenn der Alleinspieler verliert bekommt er den doppelten Spielwert abgezogen. Dies Trägt man dann in die Tabelle ein die zb so aussehen kann. Anzahl Spiele und Spieler kann varieren aber das Prinzip ist das gleiche.

"Es handelt sich um eine Ergebnistabelle für ein Kartenspiel mit 4 Spielern und 48 Einzelspielen.

Die Tabelle besteht aus einem Kopfbereich, einem Spielwert-/Gewinnstufenbereich, vier Spielerbereichen und einer abschließenden Punkteauswertung.

Kopf: Datum, Serie und Tisch sowie der Name der vier Spieler. Die Spieler werden als Platz 1, Platz 2, Platz 3 und Platz 4 bezeichnet.

Spieltabelle: Es gibt 48 Zeilen, nummeriert von 1 bis 48. Jede Zeile entspricht einem Spiel. Die Spalten sind in folgender Reihnfolge (Grundwert,Spitze "Mit",Spitze "Ohne", Hand, Schneider, Scheider Ang, Schwarz, Schwarz Ang, Offen, Positiver Spielwert, Negativer Spielwert) dann für jeder Spieler eine (Eintragungsspalte,Gew,Verl) und am eine eine Eingepasst Spalte."


Wir tragen also ein Spiel in eine Zeile ein. Ganz vorne der Grundwert. Bei Nullspielen einfach schon gleich der Spielwert. Dann schreiben wir die Spitzen in die nächste oder übernächste Spalte je nachdem ob "Mit" oder "Ohne". Dann kreuzen wir bei den Gewinnstufen die entsprechenen an. Wenn das Alleinspiel Gewonnen wurde schreiben wir in die Spalte "Positiver Spielwert" den Spielwert, wenn verloren schreiben wir in " Negativer Spielwert" den Spielwert mal 2. Diesen Wert verrechnen wir dann mit dem Punktekonto des Alleinspielers, welches am Start der Liste auf 0 ist. Bei Gewonnenem Alleinspiel dann die Anzahl der Gewonnenen Alleinspiele des Spielers in das Feld "Gew". Bei Verlorenem Alleinspiel die Anzahl der Verlorenen Alleinspieler des Spieles in das Feld "Verl". Wenn Eingepasst streiche die Zeile durch und schreibe hinten in der letzten spalte die Anzahl eingepasste Spiele in die Eingepasst Spalte.
Ganz unten in der Liste Steht das Gesamtergebnis der jeweiligen Spieler. Das Gesamtergebnis sind die Spielpunkte von oben +50 für jedes Gewonnenes Alleinspiel -50 für jedes verlorenes. (+24 bei 5 Spielern ,+30 bei 4 Spielern,+40 bei 3 Spielern) für jedes verlorenes Alleinspiel eines anderen Spielers. Dieses Gesamtergebnis soll während die ganzen Spiele eingetragen werden durchgängig aktualisiert werden.

  

  
So one player can play on multiple lists each evening. After submitting a list, each player is attributed a certain amount of points in the tournament. This is calculated in the following way:
First of all, a player's amount of played games is an important metric.
The amount of games the player has participated in in a list, can be found out the following way:

Which games he has participated in, can be found out the following way:
3-player list: The player plays every game.
4-player list: The player plays every game he is NOT "Geber" in.
5-player list: The player plays every game in which the player left of him or right of him has NOT been the "Geber".

After finding out, how many games the player has participated in, this count is added to the total amount of games the player has participated in in the tournament.
To calculate his standing in the tournament, the next thing is to add the total amount of points gained by the player in the list to the total amounts gained in the tournament. 
In the end, you calculate the average points per game to get his standing in the tournament.
Do this for every player when a list is submitted.
The amount of total games played and total points gained by a player need to be kept track of.
  
